/** Shared page fixtures, draft/panel readers, and gesture helpers for `drafts/` specs. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import type { Browser, BrowserContext, Locator, Page, Route } from "playwright/test";
import type * as PanelSeat from "../../../../dev/leaf_dev/in_page/panel_seat.ts";
import type * as TabDrafts from "../../../in_page/tab_drafts.ts";
import { writeField } from "../../harness/actions.ts";
import { expect } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, type ServedPage } from "../../harness/serve.ts";
import { SERVED_TIMEOUT_MS } from "../../harness/session.ts";
import {
  closePanelMenu,
  compose,
  openPage,
  panelControl,
  panelMenu,
  panelSettled,
  panelView,
  pressDraftControl,
  pressVisible,
  refuse,
  rendered,
  waitUntilReady,
} from "../../harness/waits.ts";
import { takeBrowserErrors } from "../../harness/watches.ts";

const panelSeat = inPage<typeof PanelSeat>("dev/leaf_dev/in_page/panel_seat.js");
export const tabDrafts = inPage<typeof TabDrafts>("tests/in_page/tab_drafts.js");

export const BOX = ".lf-response-control";
export const PANEL_REPLY = '.lf-fp-field leaf-text[name="reply"]';
export const FIELD_SEND = ".lf-fp-field .lf-compose-submit";

export const NOTED_PAGE = leafPage(
  "noted",
  '<h1 id="t">Noted</h1>' +
    '<p id="p1">The first passage under discussion, with words enough for two separate remarks to land in it.</p>' +
    '<p id="p2">A short second passage.</p>' +
    '<figure id="fig"><svg viewBox="0 0 120 40" width="120" height="40" role="img" aria-label="sample">' +
    '<rect x="2" y="2" width="116" height="36" fill="none" stroke="currentColor"></rect></svg>' +
    "<figcaption>A figure, for element anchors.</figcaption></figure>",
);

export const SEATED_QUESTION_PAGE = leafPage(
  "seated question",
  `<h1 id="h">Three jobs</h1>
<lf-test-plan id="hub" label="Before the frost">
  <lf-test-task id="jobs" status="active" talk><strong>Which jobs are worth starting?</strong>
  The mounts came down in January, the bird bath froze eleven mornings, and the camera
  is still in its box.</lf-test-task>
</lf-test-plan>`,
);

export interface DraftRecord {
  readonly text?: string;
  readonly attempt?: string;
  readonly held?: string;
  readonly [key: string]: unknown;
}

export async function withPage(
  browser: Browser,
  url: string,
  fn: (page: Page) => Promise<void>,
): Promise<void> {
  const page = await browser.newPage();
  try {
    await openPage(page, url);
    await fn(page);
  } finally {
    await page.context().close();
  }
}

export async function withContext(
  browser: Browser,
  fn: (context: BrowserContext) => Promise<void>,
  options?: Parameters<Browser["newContext"]>[0],
): Promise<void> {
  const context = await browser.newContext(options);
  try {
    await fn(context);
  } finally {
    await context.close();
  }
}

export const anchoredEvents = (items: readonly (readonly [string | null, string])[]) =>
  items.map(([section, quote]) => ({
    kind: "comment",
    author: "user" as const,
    revision: 1,
    text: "About this bit.",
    anchor: section ? { element: section, quote } : { quote },
  }));

export const postDraftEdit = (
  served: ServedPage,
  widget: string,
  value: string,
  revision = 1,
) =>
  served.postEvent({
    kind: "action",
    revision,
    widget,
    verb: "edit",
    detail: { value },
    answered: true,
  });

export function panelComment(
  served: ServedPage,
  text: string,
  options?: {
    readonly anchor?: Readonly<Record<string, unknown>>;
    readonly author?: "user" | "agent";
    readonly question?: boolean;
  },
): string {
  const author = options?.author ?? "user";
  return served.appendEvent({
    kind: "comment",
    author,
    revision: 1,
    text,
    ...(author === "agent" ? { agent: "Claude" } : {}),
    ...(options?.anchor ? { anchor: options.anchor } : {}),
    ...(options?.question ? { question: true } : {}),
  }).id;
}

export async function composeWith(page: Page, passage: string, text?: string) {
  await compose(page, passage);
  if (text !== undefined) await writeField(page.locator(BOX), text);
}

export async function chooseCommentTarget(page: Page, selector: string) {
  await page.locator(selector).scrollIntoViewIfNeeded();
  await page.keyboard.press("s");
  await expect(page.locator(".lf-select-mode-hint")).not.toHaveCount(0);
  await page.locator(selector).click();
  await expect(page.locator(BOX)).toBeFocused();
}

export async function openSeatBox(
  page: Page,
  host: string,
): Promise<{ readonly seat: Locator; readonly box: Locator }> {
  const seat = page.locator(`${host} .lf-test-threads`);
  await page.locator(`${host} .lf-test-comment`).click();
  const box = seat.locator(BOX);
  await expect(box).toBeFocused();
  return { seat, box };
}

export function seatedReply(thread: string): string {
  return `${thread} > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply`;
}

export function cancelDraft(page: Page, draftId = "draft-ops") {
  return pressDraftControl(page, "cancel", draftId);
}

export async function selectWords(page: Page, passage: string) {
  const loc = page.locator(passage);
  await loc.scrollIntoViewIfNeeded();
  const [x, y] = await loc.evaluate((el) => {
    const r = el.ownerDocument.createRange();
    r.selectNodeContents(el);
    const [line] = r.getClientRects();
    const b = el.getBoundingClientRect();
    return line
      ? ([
          line.left + Math.min(24, line.width / 2) - b.left,
          line.top + line.height / 2 - b.top,
        ] as const)
      : ([b.width / 2, b.height / 2] as const);
  });
  await loc.click({ clickCount: 3, position: { x, y } });
}

export const blurActive = (page: Page) =>
  page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());

export async function press(page: Page, ...keys: string[]) {
  for (const key of keys) await page.keyboard.press(key);
}

export async function draftsOnServer(
  page: Page,
): Promise<Readonly<Record<string, DraftRecord | undefined>>> {
  const origin = new URL(page.url()).origin;
  const response = await page.request.get(`${origin}/api/drafts`);
  try {
    if (!response.ok()) {
      throw new Error(
        `the server would not say what drafts it holds: ${response.status()}`,
      );
    }
    const body = (await response.json()) as {
      drafts: Readonly<Record<string, DraftRecord | undefined>>;
    };
    return body.drafts;
  } finally {
    await response.dispose();
  }
}

export async function storedDraft(
  page: Page,
  context: string,
): Promise<DraftRecord | null> {
  await tabDrafts.waitFor("allSent", page);
  return (await draftsOnServer(page))[context] ?? null;
}

export const storedDraftText = async (page: Page, context: string) =>
  (await storedDraft(page, context))?.text ?? null;

export const storedDraftSettled = async (page: Page, context: string) =>
  (await storedDraft(page, context)) === null;

export async function untilDraftSettled(page: Page, context: string): Promise<void> {
  await expect
    .poll(() => storedDraft(page, context), {
      message: `the server still holds the draft ${context}`,
    })
    .toBeNull();
}

export async function writeDraftElsewhere(
  page: Page,
  context: string,
  text: string,
  options?: {
    readonly over?: DraftRecord | null;
    readonly payload?: Readonly<Record<string, unknown>>;
  },
): Promise<string> {
  const current =
    options?.over !== undefined ? options.over : await storedDraft(page, context);
  const attempt = crypto.randomBytes(16).toString("hex");
  const origin = new URL(page.url()).origin;
  const response = await page.request.post(`${origin}/api/draft`, {
    data: {
      context,
      expect: current?.attempt ? [current.attempt] : [],
      record: {
        attempt,
        text,
        ...(options?.payload ? { payload: options.payload } : {}),
      },
    },
  });
  const body = (await response.json()) as { written?: boolean };
  if (!response.ok() || !body.written) {
    throw new Error(
      `writeDraftElsewhere(${context}) failed (${response.status()}): ${JSON.stringify(body)}`,
    );
  }
  return attempt;
}

export const heardDraft = (page: Page, context: string, text: string | null) =>
  tabDrafts.waitFor("holdsWords", page, [context, text]);
export const heardDraftSettled = (page: Page, context: string) =>
  tabDrafts.waitFor("settled", page, [context]);
export const panelSays = (page: Page) => panelSeat.call("panelSays", page);
export const expectPanelSays = (page: Page, words: string, says = true) =>
  panelSeat.waitFor("says", page, [words, says]);
export const fieldPress = (page: Page) =>
  page.locator(".lf-fp-field .lf-compose-press");

export async function panelMenuAt(
  page: Page,
  at: "navigate" | "annotate" | "versions",
): Promise<Locator> {
  const menu = await panelMenu(page);
  const view = at === "versions" ? "versions" : "group";
  const door = at === "versions" ? "versions" : `group:${at}`;
  await pressVisible(page, menu.locator(`.lf-fp-item[data-lf-row="${door}"]`));
  await panelSettled(page, true, view);
  return page.locator(panelView(view));
}

export async function expectErrorWaitsInMenu(
  page: Page,
  message: string,
  options?: { readonly press?: string; readonly run?: boolean },
) {
  await expect(page.locator(".lf-fp-leaf .lf-fp-error-dot")).toBeVisible();
  await (await panelControl(page, "errors")).click();
  const newest = page.locator(panelView("errors")).locator(".lf-fp-error").first();
  await expect(newest.locator(".lf-fp-error-words b")).toHaveText(message);
  const offered = newest.locator(".lf-fp-error-press");
  if (options?.press === undefined) {
    await expect(offered).toHaveCount(0);
  } else {
    await expect(offered).toHaveText(options.press);
  }
  if (options?.run) {
    await offered.click();
    await panelSettled(page, false);
  } else {
    await closePanelMenu(page);
  }
}

export async function pageComment(page: Page): Promise<Locator> {
  const host = page.locator(".lf-floating-panel");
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

export async function painted(page: Page, name: string): Promise<string> {
  const raw = await page.evaluate((hName: string) => {
    const h = CSS.highlights.get(hName);
    return h
      ? [...h]
          .map((r) => {
            if (r instanceof Range) return r.toString();
            const live = document.createRange();
            live.setStart(r.startContainer, r.startOffset);
            live.setEnd(r.endContainer, r.endOffset);
            return live.toString();
          })
          .join("")
      : "";
  }, name);
  return raw.split(/\s+/).filter(Boolean).join(" ");
}

export const pendingText = (page: Page) => painted(page, "lf-pending");

export async function anchoredCommentBoxQuote(page: Page): Promise<string> {
  return (await page.locator("#lf-anchored-comment-box-quote").textContent()) ?? "";
}

export async function restarting(page: Page, action: () => Promise<unknown>) {
  expect(takeBrowserErrors(page), "unexpected problems before restart").toEqual([]);
  await action();
  await waitUntilReady(page);
  takeBrowserErrors(page);
}

function pngChunk(tag: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(tag, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

export function solidPng(
  width: number,
  height: number,
  rgb: readonly [number, number, number],
): Buffer {
  const row = Buffer.alloc(1 + width * 3);
  row[0] = 0;
  for (let x = 0; x < width; x += 1) {
    row[1 + x * 3] = rgb[0];
    row[2 + x * 3] = rgb[1];
    row[3 + x * 3] = rgb[2];
  }
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

export async function dispatchPaste(
  field: Locator,
  png: Buffer,
  count = 1,
): Promise<void> {
  await field.evaluate(
    (target, { encoded, n }: { readonly encoded: string; readonly n: number }) => {
      const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
      const transfer = new DataTransfer();
      for (let i = 0; i < n; i += 1) {
        transfer.items.add(new File([bytes], `pasted-${i}.png`, { type: "image/png" }));
      }
      const paste = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(paste, "clipboardData", { value: transfer });
      target.dispatchEvent(paste);
    },
    { encoded: png.toString("base64"), n: count },
  );
}

export async function pasteImage(
  field: Locator,
  png: Buffer,
  count = 1,
): Promise<void> {
  const done = field
    .page()
    .waitForResponse((response) => response.url().endsWith("/api/media"));
  await dispatchPaste(field, png, count);
  await done;
  await expect(field).not.toHaveAttribute("aria-busy", "true");
}

export interface RouteQueue {
  readonly routes: Route[];
  waitFor(count: number, what?: string): Promise<void>;
  shift(): Route;
  pop(): Route;
  dispose(): Promise<void>;
}

/** Intercept matching requests on `page` into an ordered queue with event-driven
 *  `waitFor(count)` and single-handler `dispose()` that leaves `/__lf_in_page/` intact. */
export async function createRouteQueue(
  page: Page,
  pattern: string,
  when?: (route: Route) => boolean,
): Promise<RouteQueue> {
  const routes: Route[] = [];
  const waiters = new Set<() => void>();
  const wake = () => {
    for (const notify of [...waiters]) notify();
  };
  const disposable = await page.route(pattern, async (route) => {
    if (when && !when(route)) {
      await route.continue();
      return;
    }
    routes.push(route);
    wake();
  });
  return {
    routes,
    async waitFor(count: number, what = pattern): Promise<void> {
      if (routes.length >= count) return;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          waiters.delete(check);
          reject(
            new Error(
              `timed out waiting for ${count} held request(s) for ${what} (got ${routes.length})`,
            ),
          );
        }, SERVED_TIMEOUT_MS);
        const check = () => {
          if (routes.length >= count) {
            clearTimeout(timer);
            waiters.delete(check);
            resolve();
          }
        };
        waiters.add(check);
        check();
      });
    },
    shift(): Route {
      const next = routes.shift();
      if (!next) throw new Error(`no held route to shift for ${pattern}`);
      return next;
    },
    pop(): Route {
      const next = routes.pop();
      if (!next) throw new Error(`no held route to pop for ${pattern}`);
      return next;
    },
    async dispose(): Promise<void> {
      if (!page.isClosed()) {
        await disposable.dispose().catch(() => {});
      }
    },
  };
}

export interface CutOffHandle {
  restore(): void;
  cut(): void;
}

/** Block `/api/state*` and `/api/drafts` on `page` before navigation until `restore()`. */
export async function cutOff(page: Page): Promise<CutOffHandle> {
  let live = false;
  await page.route("**/api/state*", (route) =>
    live ? route.continue() : refuse(route),
  );
  await page.route("**/api/drafts", (route) =>
    live ? route.continue() : refuse(route),
  );
  return {
    restore() {
      live = true;
    },
    cut() {
      live = false;
    },
  };
}

export function hideAndShow(page: Page): Promise<void> {
  return page.evaluate(() => {
    const showAs = (state: "hidden" | "visible") => {
      Object.defineProperty(document, "visibilityState", {
        value: state,
        configurable: true,
      });
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    };
    showAs("hidden");
    showAs("visible");
  });
}

export function unlinkDrafts(pageDir: string): void {
  for (const name of fs.readdirSync(pageDir)) {
    if (/^drafts(?:@\d+)?\.json$/.test(name)) {
      fs.unlinkSync(path.join(pageDir, name));
    }
  }
}

export async function expectPreviewWords(
  target: Locator,
  words: string | RegExp,
): Promise<void> {
  const page = target.page();
  const title = await target.getAttribute("title");
  if (title !== null) {
    const pattern =
      words instanceof RegExp
        ? words
        : new RegExp(words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    await expect(target).toHaveAttribute("title", pattern);
    return;
  }
  const exact =
    words instanceof RegExp
      ? words
      : new RegExp(`^${words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
  await page.mouse.move(2, 2);
  await target.hover();
  await expect(
    page
      .locator(".lf-preview :is(.lf-preview-word, .lf-preview-detail)")
      .filter({ hasText: exact }),
  ).not.toHaveCount(0);
  await page.mouse.move(2, 2);
  if (!(await target.evaluate((node) => node.matches(":focus")))) {
    await expect(page.locator(".lf-preview")).toHaveCount(0);
  }
}

export function lineKey(filePath: string, side: "old" | "new", words: string): string {
  return JSON.stringify([filePath, side, words]);
}

export async function clearOfThePanel(page: Page, locator: Locator): Promise<boolean> {
  await rendered(page);
  const [node, card] = await Promise.all([
    locator.elementHandle(),
    page.locator(".lf-fp-card").elementHandle(),
  ]);
  if (!node || !card) {
    await node?.dispose();
    await card?.dispose();
    return false;
  }
  try {
    return await page.evaluate(
      ([el, panel]) => {
        const box = el.getBoundingClientRect();
        const b = panel.getBoundingClientRect();
        const covers = b.height > 0 && b.left < box.right && box.left < b.right;
        const foot = covers ? b.top : innerHeight;
        return box.height > 0 && box.top >= 0 && box.bottom <= foot + 0.5;
      },
      [node, card] as const,
    );
  } finally {
    await node.dispose();
    await card.dispose();
  }
}
