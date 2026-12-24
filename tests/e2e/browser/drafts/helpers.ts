/** Shared page fixtures, draft/panel readers, and gesture helpers for `drafts/` specs. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Browser, BrowserContext, Locator, Page } from "playwright/test";
import type * as PanelSeat from "../../../../dev/leaf_dev/in_page/panel_seat.ts";
import type * as TabDrafts from "../../../in_page/tab_drafts.ts";
import { storedDrafts, writeField } from "../../harness/actions.ts";
import { expect } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  closePanelMenu,
  compose,
  openPage,
  panelControl,
  panelSettled,
  panelView,
  waitUntilReady,
} from "../../harness/waits.ts";
import { takeBrowserErrors } from "../../harness/watches.ts";

const panelSeat = inPage<typeof PanelSeat>("dev/leaf_dev/in_page/panel_seat.js");
export const tabDrafts = inPage<typeof TabDrafts>("tests/in_page/tab_drafts.js");

export const BOX = ".lf-response-control";
export const DRAFT_TEXT = "Run the migration before deploying.\nIt is online.";
export const DRAFT_EDITED =
  "Run the migration before deploying. It takes about a minute.";
export const SENTENCE =
  "The version stamp never lands, so migration 0041 replays on every deploy.";

const JOURNEY_BODY =
  '<lf-board id="board"><lf-column id="col-todo" label="Todo">' +
  '<lf-card id="card-x" label="Guard the session delete"><strong>Guard the session delete</strong> One line.</lf-card>' +
  '</lf-column><lf-column id="col-done" label="Done"></lf-column></lf-board>' +
  `<lf-draft id="draft-ops"><pre>${DRAFT_TEXT}</pre></lf-draft><h2 id="notes">Notes</h2>`;

export const JOURNEY_V1 = leafPage(
  "journey",
  `<h1 id="t">Journey</h1><p id="intro">${SENTENCE}</p>${JOURNEY_BODY}<p id='p-filler'>Filler.</p>`,
);
export const JOURNEY_V2 = leafPage(
  "journey",
  `<h1 id="t">Journey</h1><p id='p-filler'>Filler.</p>${JOURNEY_BODY}<p id="intro">${SENTENCE}</p>`,
);
export const NOTED_PAGE = leafPage(
  "noted",
  '<h1 id="t">Noted</h1>' +
    '<p id="p1">The first passage under discussion, with words enough for two separate remarks to land in it.</p>' +
    '<p id="p2">A short second passage.</p>' +
    '<figure id="fig"><svg viewBox="0 0 120 40" width="120" height="40" role="img" aria-label="sample">' +
    '<rect x="2" y="2" width="116" height="36" fill="none" stroke="currentColor"></rect></svg>' +
    "<figcaption>A figure, for element anchors.</figcaption></figure>",
);

export async function withPage<T>(
  browser: Browser,
  url: string,
  fn: (page: Page) => Promise<T>,
  initScript?: string,
): Promise<T> {
  const page = await browser.newPage();
  try {
    if (initScript) await page.addInitScript(initScript);
    await openPage(page, url);
    return await fn(page);
  } finally {
    await page.context().close();
  }
}

export async function withContext<T>(
  browser: Browser,
  fn: (context: BrowserContext) => Promise<T>,
  options?: Parameters<Browser["newContext"]>[0],
): Promise<T> {
  const context = await browser.newContext(options);
  try {
    return await fn(context);
  } finally {
    await context.close();
  }
}

export function appendLog(pageDir: string, event: Readonly<Record<string, unknown>>) {
  const logPath = path.join(pageDir, "events.jsonl");
  const count = fs.existsSync(logPath)
    ? fs.readFileSync(logPath, "utf8").split("\n").filter(Boolean).length
    : 0;
  const record = {
    id: crypto.randomBytes(4).toString("hex"),
    ts: new Date().toISOString(),
    seq: count + 1,
    attention: event["author"] === "user",
    ...event,
  };
  fs.appendFileSync(logPath, `${JSON.stringify(record)}\n`, "utf8");
  return record;
}

export const anchoredEvents = (items: readonly (readonly [string | null, string])[]) =>
  items.map(([section, quote]) => ({
    kind: "comment",
    author: "user" as const,
    revision: 1,
    text: "About this bit.",
    anchor: section ? { element: section, quote } : { quote },
  }));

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

export const storedDraftText = async (page: Page, context: string) =>
  (await storedDrafts(page))[context]?.text ?? null;
export const heardDraft = (page: Page, context: string, text: string | null) =>
  tabDrafts.waitFor("holdsWords", page, [context, text]);
export const heardDraftSettled = (page: Page, context: string) =>
  tabDrafts.waitFor("settled", page, [context]);
export const expectPanelSays = (page: Page, words: string, says = true) =>
  panelSeat.waitFor("says", page, [words, says]);

export async function expectErrorWaitsInMenu(page: Page, message: string) {
  await expect(page.locator(".lf-fp-leaf .lf-fp-error-dot")).toBeVisible();
  await (await panelControl(page, "errors")).click();
  const newest = page.locator(panelView("errors")).locator(".lf-fp-error").first();
  await expect(newest.locator(".lf-fp-error-words b")).toHaveText(message);
  await expect(newest.locator(".lf-fp-error-press")).toHaveCount(0);
  await closePanelMenu(page);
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

export async function restarting(page: Page, action: () => Promise<unknown>) {
  expect(takeBrowserErrors(page), "unexpected problems before restart").toEqual([]);
  await action();
  await waitUntilReady(page);
  takeBrowserErrors(page);
}
