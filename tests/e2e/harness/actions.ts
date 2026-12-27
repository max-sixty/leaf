/** Shared HTTP event admission, panel navigation, and CDP touch helpers for
 *  Playwright browser specs. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  type Browser,
  type BrowserContext,
  type CDPSession,
  expect,
  type FrameLocator,
  type Locator,
  type Page,
  test,
} from "playwright/test";
import type * as ThreadsInPanel from "../../../dev/leaf_dev/in_page/threads_in_panel.ts";
import type * as Keyboard from "../../in_page/keyboard.ts";
import type * as TabDrafts from "../../in_page/tab_drafts.ts";
import type * as ThreadReading from "../../in_page/thread_reading.ts";
import { inPage } from "./in-page.ts";
import { PROBE_POLL_MS } from "./session.ts";
import {
  allowClipboard,
  oneFrame,
  panelSettled,
  panelTab,
  panelView,
  refuse,
  scrollSettled,
  sending,
  told,
} from "./waits.ts";

const PANEL = ".lf-floating-panel";

export const PANEL_THREAD = panelView("thread");

const keyboardInPage = inPage<typeof Keyboard>("tests/in_page/keyboard.js");
const tabDraftsInPage = inPage<typeof TabDrafts>("tests/in_page/tab_drafts.js");
const threadReading = inPage<typeof ThreadReading>("tests/in_page/thread_reading.js");
const threadsInPanel = inPage<typeof ThreadsInPanel>(
  "dev/leaf_dev/in_page/threads_in_panel.js",
);

export interface AdmittedEvent {
  readonly id: string;
  readonly kind: string;
  readonly [key: string]: unknown;
}

/** Write `html` to `served.pageDir/index.html` and wait for `page` to adopt it. */
export async function saveSource(
  served: { readonly pageDir: string },
  page: Page,
  html: string,
): Promise<void> {
  fs.writeFileSync(path.join(served.pageDir, "index.html"), html, "utf8");
  await told(page);
}

/** Write `html` to `served.pageDir/index.html`, trigger server activation through
 *  `GET /api/state`, verify no activation error, and return the active revision. */
export async function reviseSource(
  served: { readonly pageDir: string; readonly baseUrl: string },
  html: string,
): Promise<number> {
  fs.writeFileSync(path.join(served.pageDir, "index.html"), html, "utf8");
  const parsed = new URL(served.baseUrl);
  const stateUrl = new URL("api/state", parsed);
  const token = parsed.searchParams.get("t");
  if (token !== null) stateUrl.searchParams.set("t", token);
  const response = await fetch(stateUrl);
  if (!response.ok) throw new Error(`GET /api/state failed (${response.status})`);
  const body = (await response.json()) as {
    active?: { revision?: number } | null;
    source_error?: string | null;
  };
  if (body.source_error) {
    throw new Error(`activating revised source failed: ${body.source_error}`);
  }
  if (typeof body.active?.revision !== "number") {
    throw new Error(
      `GET /api/state returned no active revision: ${JSON.stringify(body)}`,
    );
  }
  return body.active.revision;
}

/** Open a plain-HTTP context addressing `localUrl` by the machine's non-loopback
 *  hostname (routing back to `127.0.0.1`), where the browser treats the origin as
 *  non-secure (`window.isSecureContext === false`). */
export async function overPlainHttp(
  browser: Browser,
  localUrl: string,
): Promise<{
  readonly context: BrowserContext;
  readonly host: string;
  readonly url: string;
}> {
  const host = os.hostname().toLowerCase();
  const context = await browser.newContext();
  await context.route(`http://${host}:*/**`, async (route) => {
    try {
      const response = await route.fetch({
        url: route.request().url().replace(host, "127.0.0.1"),
      });
      await route.fulfill({ response });
    } catch {
      await refuse(route);
    }
  });
  return { context, host, url: localUrl.replace("127.0.0.1", host) };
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
  await oneFrame(box.page());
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

type PressOptions = { readonly touch?: boolean };

const press = (control: Locator, opts?: PressOptions) =>
  opts?.touch ? control.tap() : control.click();

export async function openThreads(page: Page, opts?: PressOptions): Promise<void> {
  const host = page.locator(PANEL);
  if ((await host.getAttribute("data-lf-open")) === "threads") return;
  const back = page.getByRole("button", { name: "Back to Threads" });
  if ((await back.count()) > 0) {
    await press(back, opts);
  } else {
    const tab = await panelTab(page, "Threads", opts);
    if ((await host.getAttribute("data-lf-open")) !== "threads") {
      await press(tab, opts);
    }
  }
  await page.locator(panelView("threads")).waitFor();
  await panelSettled(page, true, "threads");
}

/** Open the floating panel's Questions view by pointer and return its settled view. */
export async function openQuestions(page: Page): Promise<Locator> {
  const tab = await panelTab(page, "Questions");
  const host = page.locator(PANEL);
  if (
    (await host.getAttribute("data-lf-open")) !== "work-list" ||
    (await tab.getAttribute("aria-pressed")) !== "true"
  ) {
    await tab.click();
  }
  const view = page.locator(panelView("work-list"));
  await view.waitFor();
  await panelSettled(page, true, "work-list");
  return view;
}

/** Return thread `key`'s row in the panel's Threads view, opening Threads and
 *  unfolding Resolved where needed. */
export async function threadRow(
  page: Page,
  key: string,
  opts?: PressOptions,
): Promise<Locator> {
  const held = await threadReading.call("threadRow", page, key);
  const rowKey = held?.key ?? key;
  const resolved = held?.resolved ?? false;
  await openThreads(page, opts);
  const row = page.locator(
    `${panelView("threads")} .lf-fp-thread[data-lf-key="${rowKey}"]`,
  );
  if (resolved && (await row.count()) === 0) {
    await expandResolvedThreads(page, opts);
    await panelSettled(page, true, "threads");
  }
  return row;
}

/** Open `threadId` in the floating panel as a reader finds it through Threads, and
 *  return its settled view. */
export async function openPanelThread(
  page: Page,
  threadId: string,
  opts?: PressOptions,
): Promise<Locator> {
  const view = page.locator(`${PANEL_THREAD}[data-lf-thread="${threadId}"]`);
  if ((await view.count()) > 0) return view;

  let rowInfo: { anchored: boolean } | null = null;
  await expect
    .poll(
      async () => {
        rowInfo = await threadReading.call("threadRow", page, threadId);
        return rowInfo !== null;
      },
      { message: `the page holds no thread ${threadId}` },
    )
    .toBe(true);
  if (rowInfo!.anchored) await threadsInPanel.call("choose", page);
  await press(await threadRow(page, threadId, opts), opts);
  await expect(view).toBeVisible();
  await panelSettled(page, true, "thread");
  await scrollSettled(page);
  return view;
}

/** Focus the floating panel's page-comment box after closing any open panel view and
 *  unfolding from the icon mark. */
export async function pageComment(page: Page): Promise<Locator> {
  const host = page.locator(PANEL);
  if ((await host.getAttribute("data-lf-open")) !== null) {
    await page.locator(".lf-fp-close").click();
    await expect(host).not.toHaveAttribute("data-lf-open", /.+/);
  }
  if ((await host.getAttribute("data-lf-rest")) === "mark") {
    await page.locator("body").press(".");
    await expect(host).toHaveAttribute("data-lf-rest", "row");
  }
  await panelSettled(page, false);
  const box = page.locator('.lf-fp-field leaf-text[name="comment"]');
  await box.click();
  await expect(box).toBeFocused();
  return box;
}

/** Triple-click the start of the first rendered text line inside `selector`. */
export async function selectWords(page: Page, selector: string): Promise<void> {
  const locator = page.locator(selector);
  await locator.scrollIntoViewIfNeeded();
  const [x, y] = await locator.evaluate((element): [number, number] => {
    const range = element.ownerDocument.createRange();
    range.selectNodeContents(element);
    const [line] = range.getClientRects();
    const box = element.getBoundingClientRect();
    if (!line) return [box.width / 2, box.height / 2];
    return [
      line.left + Math.min(24, line.width / 2) - box.left,
      line.top + line.height / 2 - box.top,
    ];
  });
  await locator.click({ clickCount: 3, position: { x, y } });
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

/** Leaf's text field (`leaf-text`) inside `scope`, optionally matched by role options. */
export function textField(
  scope: Page | Locator | FrameLocator,
  options?: Parameters<Page["getByRole"]>[1],
): Locator {
  return scope.getByRole("group", options).and(scope.locator("leaf-text"));
}

/** Paste a solid PNG from the clipboard via keyboard shortcut, as a user pastes a picture. */
export async function pastePngFromClipboard(
  page: Page,
  width: number,
  height: number,
): Promise<void> {
  await allowClipboard(page.context());
  await page.evaluate(
    async ([w, h]: readonly [number, number]) => {
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("missing 2d canvas context");
      ctx.fillStyle = "rgb(255, 128, 64)";
      ctx.fillRect(0, 0, w, h);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (png) => (png ? resolve(png) : reject(new Error("canvas.toBlob failed"))),
          "image/png",
        );
      });
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    },
    [width, height] as const,
  );
  await page.keyboard.press("ControlOrMeta+v");
}

/** Wait until Mod+Z would, or with `offered` false wouldn't, run Undo where the user is. */
export async function undoOffered(page: Page, offered: boolean = true): Promise<void> {
  await keyboardInPage.waitFor("undoOffered", page, [offered]);
}

/** Take the last gesture back once Mod+Z is offered where the user stands. */
export async function undo(page: Page): Promise<void> {
  await undoOffered(page);
  await sending(page, "the withdrawal", () => page.keyboard.press("ControlOrMeta+z"));
}

/** Wait until this tab has sent all pending drafts, then read `/api/drafts` from the server. */
export async function storedDrafts(
  page: Page,
): Promise<Readonly<Record<string, { readonly text?: string } | undefined>>> {
  await tabDraftsInPage.waitFor("allSent", page);
  const origin = new URL(page.url()).origin;
  const response = await page.request.get(`${origin}/api/drafts`);
  try {
    if (!response.ok()) {
      throw new Error(
        `the server would not say what drafts it holds: ${response.status()}`,
      );
    }
    const body = (await response.json()) as {
      drafts: Readonly<Record<string, { readonly text?: string } | undefined>>;
    };
    return body.drafts;
  } finally {
    await response.dispose();
  }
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

/** Expand the Resolved section inside the open Threads panel view if collapsed. */
export async function expandResolvedThreads(
  page: Page,
  opts?: PressOptions,
): Promise<void> {
  const heading = page.locator(`${panelView("threads")} .lf-fp-settled`);
  if ((await heading.getAttribute("aria-expanded")) !== "true") {
    await press(heading, opts);
  }
}

/** Poll until `holder` (and its descendants) carry `count` distinct `.lf-mark-note`
 *  aria-details entries. */
export async function expectCommentNotes(
  page: Page,
  holder: string,
  count: number,
): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate((sel) => {
        const root = document.querySelector(sel);
        const named = root ? [root, ...root.querySelectorAll("*")] : [];
        return [
          ...new Set(
            named.flatMap(
              (el) =>
                (el as Element & { ariaDetailsElements?: Element[] | null })
                  .ariaDetailsElements ?? [],
            ),
          ),
        ].filter((note) => note.matches(".lf-mark-note")).length;
      }, holder),
    )
    .toBe(count);
}

/** The accessible names of what the element `selector` names as its details, as a screen
 *  reader is given them. */
export async function accessibleDetails(
  page: Page,
  selector: string,
): Promise<string[]> {
  type AxNode = {
    name?: { value?: string };
    properties?: readonly {
      name: string;
      value?: { relatedNodes?: readonly { backendDOMNodeId: number }[] };
    }[];
  };
  const cdp = await openDevtools(page);
  try {
    const { root } = (await cdp.send("DOM.getDocument")) as {
      root: { nodeId: number };
    };
    const { nodeId } = (await cdp.send("DOM.querySelector", {
      nodeId: root.nodeId,
      selector,
    })) as { nodeId: number };
    const axTree = (params: Record<string, unknown>) =>
      cdp.send("Accessibility.getPartialAXTree", {
        ...params,
        fetchRelatives: false,
      }) as Promise<{ nodes: readonly AxNode[] }>;
    const ids = ((await axTree({ nodeId })).nodes[0]?.properties ?? [])
      .filter((p) => p.name === "details")
      .flatMap((p) => p.value?.relatedNodes?.map((r) => r.backendDOMNodeId) ?? []);
    return Promise.all(
      ids.map(
        async (backendNodeId) =>
          (await axTree({ backendNodeId })).nodes[0]?.name?.value ?? "",
      ),
    );
  } finally {
    await cdp.detach();
  }
}

/** Wait until the page's own reading holds `count` open threads. */
export async function expectOpenThreads(page: Page, count: number): Promise<void> {
  await threadReading.waitFor("holdsOpenThreads", page, [count], {
    polling: PROBE_POLL_MS,
  });
}

/** The ✕ in the panel's row that ends the mode standing, such as Draw or Select mode. */
export const modeExit = (page: Page): Locator =>
  page.locator(".lf-fp-row > .lf-fp-exit");

/** The code of Select mode's hint standing nearest `selector`'s upper-left corner. */
export function hintCodeAt(page: Page, selector: string): Promise<string> {
  return page.evaluate((sel: string) => {
    const target = document.querySelector(sel)?.getBoundingClientRect();
    if (!target) throw new Error(`missing target ${sel}`);
    const nearest = [
      ...document.querySelectorAll<HTMLElement>(".lf-select-mode-hint"),
    ].sort((a, b) => {
      const ar = a.getBoundingClientRect();
      const br = b.getBoundingClientRect();
      return (
        Math.hypot(ar.left - target.left, ar.top - target.top) -
        Math.hypot(br.left - target.left, br.top - target.top)
      );
    })[0];
    const code = nearest?.dataset["lfHintCode"];
    if (!code) throw new Error("missing nearest hint code");
    return code;
  }, selector);
}
