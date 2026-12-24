/** Shared fixtures and helpers reused across margin Playwright specs. */
import {
  type Browser,
  type BrowserContextOptions,
  expect,
  type Frame,
  type Locator,
  type Page,
} from "playwright/test";
import type * as Contributions from "../../../../dev/leaf_dev/in_page/contributions.ts";
import { inPage } from "../../harness/in-page.ts";
import { QUESTION_PAGE, SUGGESTION_PAGE } from "../../harness/pages.ts";
import { runLeaf, type ServeFixture } from "../../harness/serve.ts";
import {
  openPage,
  panelMenu,
  panelSettled,
  panelView,
  pressVisible,
} from "../../harness/waits.ts";

export const contributions = inPage<
  Pick<typeof Contributions, "drawn" | "presses" | "withdraw">
>("dev/leaf_dev/in_page/contributions.js");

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

export interface Edges {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export function rectsMeet(a: Edges, b: Edges): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

export function regionsSideBySide(regions: string, columns = "1fr 1fr"): string {
  return `<style>
#${regions} { display: grid; grid-template-columns: ${columns}; }
@media (width < 720px) { #${regions} { grid-template-columns: 1fr; } }
</style>`;
}

export async function paneScrollBehavior(
  pane: Locator,
  behavior: "bounded" | "flow",
): Promise<void> {
  await expect
    .poll(() =>
      pane.evaluate((node) => {
        const body = [...node.children].find((c) => !c.matches("header, footer"));
        if (!body) return null;
        return /auto|scroll/.test(getComputedStyle(body).overflowY)
          ? "bounded"
          : "flow";
      }),
    )
    .toBe(behavior);
}

export async function panelControlAt(
  page: Page,
  key: string,
  at: "annotate" | "navigate" | "versions",
): Promise<Locator> {
  const menu = await panelMenu(page);
  const view = at === "versions" ? "versions" : "group";
  const door = at === "versions" ? "versions" : `group:${at}`;
  await pressVisible(page, menu.locator(`.lf-fp-item[data-lf-row="${door}"]`));
  await panelSettled(page, true, view);
  const control = page
    .locator(panelView(view))
    .locator(`.lf-fp-item[data-lf-row="${key}"]`);
  await expect(control).toBeVisible();
  return control;
}

export function readEdges(locator: Locator): Promise<Edges> {
  return locator.evaluate((el) => el.getBoundingClientRect().toJSON() as Edges);
}

export function scrollInstant(page: Page, top: number): Promise<void> {
  return page.evaluate((y) => scrollTo({ top: y, behavior: "instant" }), top);
}

/** Wheel `page` by `dy` and wait until the resulting document scroll event fires. */
export async function wheelStep(page: Page, dy: number): Promise<void> {
  await page.evaluate(() => {
    const win = window as Window & { __lfWheelMoved?: boolean };
    win.__lfWheelMoved = false;
    document.addEventListener("scroll", () => (win.__lfWheelMoved = true), {
      once: true,
    });
  });
  await page.mouse.wheel(0, dy);
  await page.waitForFunction(
    () => (window as Window & { __lfWheelMoved?: boolean }).__lfWheelMoved,
  );
}

/** Serve `QUESTION_PAGE` with `#bracket` answered (`br-steel`) and commented on, plus
 *  any extra carried comments appended afterward. */
export async function serveQuestionCommented(
  serve: ServeFixture,
  extraComments: readonly ReturnType<typeof commentOn>[] = [],
) {
  const served = await serve(QUESTION_PAGE);
  await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "bracket",
    verb: "choose",
    detail: { value: ["br-steel"] },
    answered: true,
  });
  served.appendEvent(
    commentOn("bracket", "Check whether these jobs can share one visit."),
  );
  for (const comment of extraComments) served.appendEvent(comment);
  return served;
}
