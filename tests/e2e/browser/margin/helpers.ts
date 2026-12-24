/** Shared fixtures and helpers reused across margin Playwright specs. */
import {
  type Browser,
  type BrowserContextOptions,
  expect,
  type Frame,
  type Locator,
  type Page,
} from "playwright/test";
import { SUGGESTION_PAGE } from "../../harness/pages.ts";
import { runLeaf } from "../../harness/serve.ts";
import { openPage } from "../../harness/waits.ts";

export const MARGIN_ENTRY_KEYBOARD_PAGE = SUGGESTION_PAGE.replace(
  '<p id="replace">',
  '<a id="before-margin-entries" href="#replace">Before margin entries</a><p id="replace">',
).replace(
  '<p id="insert">',
  '<a id="after-margin-entries" href="#insert">After margin entries</a><p id="insert">',
);

export const rowFor = (page: Page, id: string) =>
  page.locator(`[data-lf-margin-for="${id}"]`);

export const suggestionOwner = (id: string) => `suggestion:${id}`;

export function commentOn(
  element: string,
  text = "A comment on this.",
  quote?: string,
) {
  return {
    kind: "comment" as const,
    author: "user" as const,
    revision: 1,
    text,
    anchor: quote ? { element, quote } : { element },
  };
}

export function marginControl(
  scope: Page | Frame | Locator,
  owner: string,
  key?: string,
  options?: { readonly visible?: boolean },
): Locator {
  const base = `[data-lf-margin-entry-owner="${owner}"]`;
  const sel = key === undefined ? base : `${base}[data-lf-margin-entry-key="${key}"]`;
  return scope.locator(`${sel}${options?.visible === false ? "" : ":visible"}`);
}

export function expectNear(
  actual: number,
  expected: number,
  tolerance: number,
  detail?: unknown,
): void {
  const msg =
    detail === undefined ? `${actual} vs ${expected}` : JSON.stringify(detail);
  expect(Math.abs(actual - expected), msg).toBeLessThanOrEqual(tolerance);
}

export function readMainColumn(page: Page): Promise<readonly [number, number]> {
  return page.locator("main").evaluate((el) => {
    const box = el.getBoundingClientRect();
    return [box.left, box.right] as const;
  });
}

export function blurActive(page: Page): Promise<void> {
  return page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

export async function openPageMap(page: Page): Promise<Locator> {
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+p");
  return page.locator(".lf-page-map-dialog");
}

export async function claimPage(
  pageDir: string,
  env: NodeJS.ProcessEnv,
): Promise<void> {
  await runLeaf(["hook", "--harness", "claude-code"], env, {
    input: JSON.stringify({
      session_id: env["CLAUDE_CODE_SESSION_ID"],
      hook_event_name: "PreToolUse",
    }),
  });
  await runLeaf(["page", "claim", "--alongside", pageDir], env);
}

/** Open a watched page in a fresh context kept alive until test teardown drains watches. */
export async function openNewPage(
  browser: Browser,
  url: string,
  options?: BrowserContextOptions,
): Promise<Page> {
  return openPage(await browser.newPage(options), url);
}

export function dispatchResizes(page: Page, passes = 1): Promise<void> {
  return page.evaluate(async (count) => {
    for (let i = 0; i < count; i += 1) {
      window.dispatchEvent(new Event("resize"));
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    }
  }, passes);
}

export async function expectNoAttributeMutations(
  root: Locator,
  attributes: readonly string[],
  passes = 3,
  options?: { readonly subtree?: boolean },
): Promise<void> {
  const mutated = await root.evaluate(
    async (el, [attrs, count, subtree]) => {
      const seen: string[] = [];
      const observer = new MutationObserver((records) => {
        for (const r of records) if (r.attributeName) seen.push(r.attributeName);
      });
      observer.observe(el, { attributes: true, attributeFilter: [...attrs], subtree });
      try {
        for (let i = 0; i < count; i += 1) {
          window.dispatchEvent(new Event("resize"));
          await new Promise<void>((r) =>
            requestAnimationFrame(() => requestAnimationFrame(() => r())),
          );
        }
      } finally {
        observer.disconnect();
      }
      return seen;
    },
    [attributes, passes, options?.subtree ?? false] as const,
  );
  expect(mutated).toEqual([]);
}
