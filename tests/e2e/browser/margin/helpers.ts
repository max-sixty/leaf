/** Shared fixtures and helpers reused across margin Playwright specs. */
import fs from "node:fs";
import path from "node:path";
import {
  type Browser,
  type BrowserContextOptions,
  expect,
  type Frame,
  type Locator,
  type Page,
} from "playwright/test";
import type * as Contributions from "../../../../dev/leaf_dev/in_page/contributions.ts";
import type * as MarginCard from "../../../in_page/margin_card.ts";
import { inPage } from "../../harness/in-page.ts";
import { QUESTION_PAGE, SUGGESTION_PAGE } from "../../harness/pages.ts";
import { leafPage, runLeaf, type ServeFixture } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import { openPage } from "../../harness/waits.ts";
import { takeBrowserErrors } from "../../harness/watches.ts";

export const contributions = inPage<
  Pick<typeof Contributions, "drawn" | "presses" | "withdraw">
>("dev/leaf_dev/in_page/contributions.js");

export const marginCardInPage = inPage<typeof MarginCard>(
  "tests/in_page/margin_card.js",
);

export const COMMENT_ON_QUESTION = {
  kind: "comment",
  author: "user" as const,
  revision: 1,
  text: "Check whether these jobs can share one visit.",
  anchor: { element: "bracket" },
};

/** A comment whose lines take the card's whole measure, for a case about the room a
 *  placement gives the card rather than the width a short thread takes inside it. */
export const PARAGRAPH_ON_QUESTION = {
  ...COMMENT_ON_QUESTION,
  text:
    "Check whether these jobs can share one visit: the mounts, the bracket and " +
    "the cable run all need the same ladder and the same afternoon, and one visit would " +
    "halve the call-out charge.",
};

export const ACTION_ON_QUESTION = {
  kind: "action",
  author: "user" as const,
  revision: 1,
  widget: "bracket",
  verb: "choose",
  detail: { value: ["br-steel"] },
  answered: true,
  meaning: {
    scope: "page",
    unit: "bracket",
    depends: ["br-steel", "bracket"],
    answer: null,
    state: {
      origin: "lf-options",
      unit: "widget",
      record: { kind: "attribute", attr: "selected" },
      creates: null,
      decides: false,
      detail: {
        type: "object",
        properties: {
          value: {
            type: "array",
            items: { type: "string" },
            uniqueItems: true,
          },
        },
        required: ["value"],
        additionalProperties: false,
      },
    },
  },
};

export const LONG_THREAD_PAGE = leafPage(
  "Long thread",
  `
<h1 id="title">Long thread</h1>
<p>The open questions follow.</p>
<section id="open"><h2>What this leaves open</h2>
<p>Two layers close onto the control that opened them rather than the page.</p>
</section>
`,
);

export const LONG_THREAD_ROOT = {
  kind: "comment",
  author: "user" as const,
  revision: 1,
  text: "What should we do about these, and why are they hard to follow?",
  anchor: { element: "open" },
  id: "a".repeat(32),
  ts: "2026-09-18T18:29:21-07:00",
};

export const LONG_THREAD = [
  LONG_THREAD_ROOT,
  {
    kind: "reply",
    author: "agent" as const,
    agent: "Claude",
    parent: LONG_THREAD_ROOT.id,
    responds: LONG_THREAD_ROOT.id,
    revision: 1,
    text: Array.from(
      { length: 12 },
      (_, idx) =>
        `${idx + 1}. A layer the mouse opened closes to the page, so the Escape that ` +
        "follows a click lands where the user was reading rather than on the " +
        "button they pressed.",
    ).join("\n\n"),
    id: "b".repeat(32),
    ts: "2026-09-18T18:34:26-07:00",
  },
  {
    kind: "reply",
    author: "user" as const,
    parent: LONG_THREAD_ROOT.id,
    revision: 1,
    text: "Start with the first two.",
    id: "c".repeat(32),
    ts: "2026-09-18T18:42:22-07:00",
  },
] as const;

export function readCardOutline(card: Locator): Promise<readonly [number, number]> {
  return card.evaluate((node) => {
    const face = node.querySelector(".lf-margin-preview-card")!.getBoundingClientRect();
    return [face.top, face.bottom] as const;
  });
}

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

/** Serve `QUESTION_PAGE` with `#bracket` answered (`br-steel`) and commented on. */
export async function serveQuestionCommented(serve: ServeFixture) {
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
  return served;
}

export const MARGIN_ACTIONS_PAGE = leafPage(
  "Margin actions",
  `<h1 id="t">Margin actions</h1>
<p id="change-forms">
  <span><strong>Replace.</strong> The sample meeting starts at
    <lf-suggestion id="s-replace"><lf-old>nine.</lf-old><lf-new>ten.</lf-new></lf-suggestion></span>
  <span><strong>Insert.</strong> Bring a notebook.
    <lf-suggestion id="s-insert"><lf-new> A pencil is useful too.</lf-new></lf-suggestion></span>
  <span><strong>Delete.</strong> The room is upstairs.
    <lf-suggestion id="s-delete"><lf-old> Please arrive an hour early.</lf-old></lf-suggestion></span>
</p>
<p id="editing-guide">Edit the draft below, then save it.</p>
<lf-draft id="d-draft"><pre>Write a **different invitation** here.</pre></lf-draft>
<p id="crowded-line">Use the
  <lf-suggestion id="s-crowded"><lf-old>courtyard</lf-old><lf-new>covered terrace</lf-new></lf-suggestion>
  for the practice session.</p>`,
);

export async function unfold(item: Locator): Promise<void> {
  if (
    (await item.getAttribute("data-lf-folded")) !== null &&
    (await item.getAttribute("data-lf-options-open")) === null
  ) {
    await item.locator(".lf-margin-more").click();
  }
}

let cachedAxeSource: string | undefined;
export function loadAxeSource(): string {
  if (cachedAxeSource !== undefined) return cachedAxeSource;
  const libDir = path.join(REPO_ROOT, ".venv", "lib");
  for (const entry of fs.readdirSync(libDir)) {
    const p = path.join(
      libDir,
      entry,
      "site-packages/axe_playwright_python/axe.min.js",
    );
    if (fs.existsSync(p)) return (cachedAxeSource = fs.readFileSync(p, "utf8"));
  }
  throw new Error(`axe.min.js not found under ${libDir}`);
}

/** Words axe could not check contrast for because another box overlaps them (`bgOverlap`). */
export async function overlappedWords(page: Page): Promise<string[]> {
  await page.evaluate((src) => {
    if (!("axe" in window)) (0, eval)(src);
  }, loadAxeSource());
  return page.evaluate(async () => {
    const { axe } = window as unknown as {
      axe: {
        run: (o: unknown) => Promise<{
          incomplete: Array<{
            nodes: Array<{
              target: string[];
              any: Array<{ data?: { messageKey?: string } }>;
            }>;
          }>;
        }>;
      };
    };
    const result = await axe.run({
      runOnly: { type: "rule", values: ["color-contrast"] },
      resultTypes: ["incomplete"],
      iframes: false,
    });
    return result.incomplete
      .flatMap((r) => r.nodes)
      .filter((n) => n.any.some((c) => c.data?.messageKey === "bgOverlap"))
      .map((n) => n.target.join(" >>> "));
  });
}

/** Poll browser problems recorded on `page` until `expected.length` arrive, then assert
 *  exact count, kind, and order via `toMatchObject`. */
export async function expectReported(
  page: Page,
  ...expected: Record<string, unknown>[]
): Promise<void> {
  const seen: ReturnType<typeof takeBrowserErrors> = [];
  await expect
    .poll(() => {
      seen.push(...takeBrowserErrors(page));
      return seen.length;
    })
    .toBeGreaterThanOrEqual(expected.length);
  expect(seen).toMatchObject(expected);
}
