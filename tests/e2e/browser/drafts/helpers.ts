/** Shared page fixtures, draft/panel readers, and gesture helpers for `drafts/` specs. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import type {
  Browser,
  BrowserContext,
  CDPSession,
  Locator,
  Page,
} from "playwright/test";
import type * as PanelSeat from "../../../../dev/leaf_dev/in_page/panel_seat.ts";
import type * as TabDrafts from "../../../in_page/tab_drafts.ts";
import {
  pageComment,
  selectWords,
  storedDrafts,
  writeField,
} from "../../harness/actions.ts";
import { expect } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { type ServedPage } from "../../harness/serve.ts";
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
import { recordPickup } from "../margin/helpers.ts";
import { appendComment, LANDING_WORDS } from "../threads/support.ts";

export { pageComment, selectWords };

const panelSeat = inPage<typeof PanelSeat>("dev/leaf_dev/in_page/panel_seat.js");
export const tabDrafts = inPage<typeof TabDrafts>("tests/in_page/tab_drafts.js");

export const BOX = ".lf-response-control";
export const FIELD_SEND = ".lf-fp-field .lf-compose-submit";

export const MARGIN_EDITOR_ROOTS = `
window.marginEditorRoots = new WeakMap();
const attach = Element.prototype.attachShadow;
Element.prototype.attachShadow = function(options) {
  const root = attach.call(this, options);
  if (this.localName === 'leaf-text') window.marginEditorRoots.set(this, root);
  return root;
};`;

export const FAKE_RECOGNITION = `
window.lfRecognizers = [];
window.SpeechRecognition = class {
  constructor() { this.aborted = false; window.lfRecognizers.push(this); }
  start() { setTimeout(() => this.onstart?.()); }
  stop() { setTimeout(() => this.onend?.()); }
  abort() { this.aborted = true; }
};`;

export interface FakeRecognizerWindow extends Window {
  lfRecognizers: {
    aborted: boolean;
    onresult?: (event: {
      results: readonly (readonly { readonly transcript: string }[])[];
    }) => void;
  }[];
}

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

export function seedPanelThreads(
  served: ServedPage,
  threads: number,
  longIndex: number | null = null,
  messages = 12,
): string[] {
  const roots: string[] = [];
  for (let i = 0; i < threads; i += 1) {
    const root = appendComment(served, `Thread ${i} opening. ${LANDING_WORDS}`);
    roots.push(root);
    const turns = i === longIndex ? messages : 2;
    for (let turn = 1; turn < turns; turn += 1) {
      const agent = turn % 2 === 1;
      served.appendEvent({
        kind: "reply",
        author: agent ? "agent" : "user",
        ...(agent ? { agent: "Codex" } : {}),
        parent: root,
        text: `Turn ${turn} of thread ${i}. ${LANDING_WORDS}`,
      });
    }
  }
  return roots;
}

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

export const seatedReply = (thread: string) =>
  `${thread} > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply`;

export const cancelDraft = (page: Page) =>
  pressDraftControl(page, "cancel", "draft-ops");

export const blurActive = (page: Page) =>
  page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());

export async function press(page: Page, ...keys: string[]) {
  for (const key of keys) await page.keyboard.press(key);
}

/** One-shot read of a `leaf-text` or textarea selection range `[start, end]`. */
export const readCaret = (field: Locator) =>
  field.evaluate((el) => {
    const ta = el as HTMLTextAreaElement;
    return [ta.selectionStart, ta.selectionEnd] as const;
  });

export const setCaret = (field: Locator, start: number, end = start) =>
  field.evaluate(
    (el, [s, e]: readonly [number, number]) => {
      (el as HTMLTextAreaElement).setSelectionRange(s, e);
    },
    [start, end] as const,
  );

/** Read `/api/drafts` directly from the server without waiting for this tab's pending
 *  writes to drain (use `storedDraft` / `storedDrafts` for settled reads). */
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

export const draftTexts = async (page: Page) =>
  Object.values(await storedDrafts(page)).map((draft) => draft?.text ?? "");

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
  payload?: Readonly<Record<string, unknown>>,
): Promise<void> {
  const current = await storedDraft(page, context);
  const attempt = crypto.randomBytes(16).toString("hex");
  const origin = new URL(page.url()).origin;
  const response = await page.request.post(`${origin}/api/draft`, {
    data: {
      context,
      expect: current?.attempt ? [current.attempt] : [],
      record: {
        attempt,
        text,
        ...(payload ? { payload } : {}),
      },
    },
  });
  const body = (await response.json()) as { written?: boolean };
  if (!response.ok() || !body.written) {
    throw new Error(
      `writeDraftElsewhere(${context}) failed (${response.status()}): ${JSON.stringify(body)}`,
    );
  }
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
export const lostError = (page: Page) =>
  page.locator(
    '.lf-fp-peek[data-lf-shown][data-lf-kind="error"], .lf-floating-panel:not(:has(.lf-fp-peek[data-lf-shown][data-lf-kind="error"])) .lf-fp-field:has(leaf-text[data-lf-says="error"])',
  );

export async function openNavigateMenu(page: Page): Promise<Locator> {
  const menu = await panelMenu(page);
  await pressVisible(page, menu.locator('.lf-fp-item[data-lf-row="group:navigate"]'));
  await panelSettled(page, true, "group");
  return page.locator(panelView("group"));
}

export async function expectErrorWaitsInMenu(
  page: Page,
  message: string,
  runPress?: string,
) {
  await expect(page.locator(".lf-fp-icon .lf-fp-error-dot")).toBeVisible();
  await (await panelControl(page, "errors")).click();
  const newest = page.locator(panelView("errors")).locator(".lf-fp-error").first();
  await expect(newest.locator(".lf-fp-error-words b")).toHaveText(message);
  const offered = newest.locator(".lf-fp-error-press");
  if (runPress === undefined) {
    await expect(offered).toHaveCount(0);
    await closePanelMenu(page);
  } else {
    await expect(offered).toHaveText(runPress);
    await offered.click();
    await panelSettled(page, false);
  }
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

/** A PNG of one colour, with one rectangle of another where `patch` gives one. */
export function solidPng(
  width: number,
  height: number,
  rgb: readonly [number, number, number],
  patch?: {
    readonly at: readonly [x: number, y: number];
    readonly size: readonly [width: number, height: number];
    readonly rgb: readonly [number, number, number];
  },
): Buffer {
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x += 1) row.set(rgb, 1 + x * 3);
  const rows = Array<Buffer>(height).fill(row);
  if (patch) {
    const patched = Buffer.from(row);
    for (let x = 0; x < patch.size[0]; x += 1)
      patched.set(patch.rgb, 1 + (patch.at[0] + x) * 3);
    rows.fill(patched, patch.at[1], patch.at[1] + patch.size[1]);
  }
  const raw = Buffer.concat(rows);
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

export const SAMPLE_PNG = solidPng(40, 30, [255, 128, 64]);

export async function dispatchPaste(
  field: Locator,
  png: Buffer,
  count = 1,
): Promise<void> {
  await field.evaluate(
    (target, { encoded, n }: { encoded: string; n: number }) => {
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

export async function pasteImage(field: Locator, png: Buffer): Promise<void> {
  const done = field
    .page()
    .waitForResponse((response) => response.url().endsWith("/api/media"));
  await dispatchPaste(field, png);
  await done;
  await expect(field).not.toHaveAttribute("aria-busy", "true");
}

/** Block `/api/state*` and `/api/drafts` on `page` until `restore()`, and again after
 *  `cut()`. */
export async function cutOff(page: Page): Promise<{ restore(): void; cut(): void }> {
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
  const matching = fs
    .readdirSync(pageDir)
    .filter((name) => /^drafts(?:@\d+)?\.json$/.test(name));
  expect(
    matching.length,
    `expected at least one drafts*.json file to delete in ${pageDir}`,
  ).toBeGreaterThan(0);
  for (const name of matching) {
    fs.unlinkSync(path.join(pageDir, name));
  }
}

export function lineKey(filePath: string, side: "old" | "new", words: string): string {
  return JSON.stringify([filePath, side, words]);
}

export async function clearOfThePanel(page: Page, locator: Locator): Promise<boolean> {
  await rendered(page);
  return locator.evaluate((el) => {
    const panel = document.querySelector(".lf-fp-card");
    if (!panel) return false;
    const box = el.getBoundingClientRect();
    const b = panel.getBoundingClientRect();
    const covers = b.height > 0 && b.left < box.right && box.left < b.right;
    const foot = covers ? b.top : innerHeight;
    return box.height > 0 && box.top >= 0 && box.bottom <= foot + 0.5;
  });
}

/** Run `functionDeclaration` with `this` bound to the active element's closed shadow root
 *  via Chromium DevTools. */
export async function callOnActiveShadow<T>(
  cdp: CDPSession,
  functionDeclaration: string,
): Promise<T> {
  const focused = (await cdp.send("Runtime.evaluate", {
    expression: "document.activeElement",
  })) as { result: { objectId: string } };
  const { node } = (await cdp.send("DOM.describeNode", {
    objectId: focused.result.objectId,
    depth: 1,
  })) as { node: { shadowRoots: readonly { backendNodeId: number }[] } };
  const { object } = (await cdp.send("DOM.resolveNode", {
    backendNodeId: node.shadowRoots[0]!.backendNodeId,
  })) as { object: { objectId: string } };
  const called = (await cdp.send("Runtime.callFunctionOn", {
    objectId: object.objectId,
    returnByValue: true,
    functionDeclaration,
  })) as { result: { value: T } };
  return called.result.value;
}

/** Record that the agent has been told of every edit saved so far, so that its next
 *  rewrite of a draft takes effect. */
export const tellOfEdits = async (page: Page, served: ServedPage) => {
  const edits = (await served.readEvents()).filter(({ kind }) => kind === "action");
  await recordPickup(
    page,
    served,
    edits.map(({ id }) => String(id)),
  );
};
