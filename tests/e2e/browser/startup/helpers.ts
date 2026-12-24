/** Shared startup-spec helpers: widget fixtures, readiness/path utilities, SSE news
 *  peek, visibility toggles, aria-details comment notes, and hover previews. */
import fs from "node:fs";
import path from "node:path";
import { expect, type Frame, type Locator, type Page } from "playwright/test";
import { REPO_ROOT } from "../../harness/session.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";

const WIDGET_FIXTURES = path.join(REPO_ROOT, "tests", "fixtures", "widgets");

export const askedAgain = (url: string) =>
  `${url}${url.includes("?") ? "&" : "?"}_leaf-recovered`;

export const widgetFixture = (name: string) =>
  fs.readFileSync(path.join(WIDGET_FIXTURES, name), "utf8");

export const pagePath = (url: string) =>
  new URL(url).pathname.replace(/^\/[0-9a-f]{16}(?=\/)/, "");

export const readiness = (target: Page | Frame): Promise<string | null> =>
  target.evaluate(() => {
    const entry = document.querySelector<HTMLScriptElement>("script[data-lf-entry]");
    return entry?.lfReadiness
      ? (entry.lfReadiness(null, undefined) ?? null)
      : "started";
  });

export const setVisibility = (
  page: Page,
  ...states: readonly ("hidden" | "visible")[]
) =>
  page.evaluate((values) => {
    for (const value of values) {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => value,
      });
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    }
  }, states);

export const blurActive = (page: Page) =>
  page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

export async function expectPreviewWords(
  target: Locator,
  words: string,
): Promise<void> {
  const page = target.page();
  await page.mouse.move(2, 2);
  await target.hover();
  const exact = new RegExp(`^${words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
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

export async function readFirstNews(
  baseUrl: string,
): Promise<{ readonly reading: string; readonly drafts: string }> {
  const parsed = new URL(baseUrl);
  const newsUrl = new URL("api/news", parsed);
  const token = parsed.searchParams.get("t");
  if (token !== null) newsUrl.searchParams.set("t", token);
  const controller = new AbortController();
  const response = await fetch(newsUrl, { signal: controller.signal });
  if (!response.ok || !response.body)
    throw new Error(`GET /api/news failed (${response.status})`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split("\n\n");
      buffer = blocks.pop() ?? "";
      for (const block of blocks) {
        const dataLine = block.includes("event: news")
          ? block.split("\n").find((line) => line.startsWith("data: "))
          : undefined;
        if (dataLine)
          return JSON.parse(dataLine.slice(6)) as { reading: string; drafts: string };
      }
    }
    throw new Error("news stream ended before emitting a news event");
  } finally {
    controller.abort();
    await reader.cancel().catch(() => {});
  }
}

export async function pressCommentNote(page: Page, holder: string): Promise<void> {
  const handle = await page.waitForFunction((selector: string) => {
    const root = document.querySelector(selector);
    const els = root ? [root, ...root.querySelectorAll("*")] : [];
    return (
      els
        .flatMap(
          (el) =>
            (el as HTMLElement & { ariaDetailsElements?: Element[] })
              .ariaDetailsElements ?? [],
        )
        .find((n) => n.matches(".lf-mark-note")) ?? null
    );
  }, holder);
  try {
    await handle.asElement()!.press("Enter");
  } finally {
    await handle.dispose();
  }
}

export async function collectErrorTexts(
  page: Page,
  expected: readonly string[],
  count: number,
): Promise<Array<{ readonly firstLine: string; readonly text: string }>> {
  const out: Array<{ firstLine: string; text: string }> = [];
  while (out.length < count) {
    for (const err of await consumeBrowserErrors(page, ...expected)) {
      const text = String(err.values["text"] ?? "");
      out.push({ firstLine: text.split("\n")[0] ?? "", text });
    }
  }
  return out;
}
