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
import { openDevtools } from "../../harness/actions.ts";
import { inPage } from "../../harness/in-page.ts";
import { QUESTION_PAGE, SUGGESTION_PAGE } from "../../harness/pages.ts";
import { leafPage, runLeaf, type ServeFixture } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import { openPage, scrollSettled } from "../../harness/waits.ts";
import { takeBrowserErrors } from "../../harness/watches.ts";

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

/** Record that the claiming session's turn took `eventIds` in, or that its harness gave
 *  up on them with `failure`. */
export async function recordPickup(
  page: Page,
  served: Awaited<ReturnType<ServeFixture>>,
  eventIds: readonly string[],
  failure?: string,
): Promise<void> {
  const response = await page.request.get(
    `${new URL(served.baseUrl).origin}/api/state`,
  );
  try {
    const state = (await response.json()) as {
      claim_session: string | null;
      turn: string | null;
    };
    served.appendEvent({
      kind: "pickup",
      author: "page",
      events: [...eventIds],
      session: state.claim_session,
      ...(failure
        ? { phase: "failed", turn: null, failure }
        : { phase: "opened", turn: state.turn }),
    });
  } finally {
    await response.dispose();
  }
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

export const SUBJECT_MARK = "#ff0044";
export const FOLLOWER_MARK = "#00cc44";

/** One drawn picture: the top of each mark in CSS pixels, null where the picture shows
 *  none of it, and how many CSS pixels one of the picture's pixels covers. */
interface MarkedFrame {
  readonly subject: number | null;
  readonly follower: number | null;
  readonly scale: number;
}

/** Find the marks in `pictures`, base64 images of `page`'s whole viewport. */
export function markedFrames(
  page: Page,
  pictures: readonly string[],
): Promise<MarkedFrame[]> {
  return page.evaluate(
    async ([frames, vpWidth]) => {
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      const out: MarkedFrame[] = [];
      for (const b64 of frames) {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const bmp = await createImageBitmap(new Blob([bytes]));
        [canvas.width, canvas.height] = [bmp.width, bmp.height];
        ctx.drawImage(bmp, 0, 0);
        bmp.close();
        const {
          data,
          width: w,
          height: h,
        } = ctx.getImageData(0, 0, canvas.width, canvas.height);
        let [subj, foll]: [number | null, number | null] = [null, null];
        for (let y = 0; y < h && (subj === null || foll === null); y += 1) {
          for (let x = 0; x < w; x += 1) {
            const i = (y * w + x) * 4;
            const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
            if (subj === null && r > 180 && g < 60 && b < 130) subj = y;
            if (foll === null && r < 60 && g > 130 && b < 130) foll = y;
          }
        }
        const scale = vpWidth / w;
        out.push({
          subject: subj === null ? null : subj * scale,
          follower: foll === null ? null : foll * scale,
          scale,
        });
      }
      return out;
    },
    [pictures, page.viewportSize()!.width] as const,
  );
}

/** Every frame Chrome drew while `body` ran. Skips the test in another engine. */
export async function compositorFrames(
  page: Page,
  body: () => Promise<void>,
): Promise<MarkedFrame[]> {
  const cdp = await openDevtools(page);
  const snapshots: string[] = [];
  const done = Promise.withResolvers<void>();
  cdp.on(
    "Tracing.dataCollected",
    (d: { value: { name?: string; args?: { snapshot?: string } }[] }) => {
      for (const e of d.value)
        if (e.name === "Screenshot" && e.args?.snapshot)
          snapshots.push(e.args.snapshot);
    },
  );
  cdp.on("Tracing.tracingComplete", () => done.resolve());
  try {
    await cdp.send("Tracing.start", {
      traceConfig: {
        includedCategories: ["disabled-by-default-devtools.screenshot"],
        excludedCategories: ["*"],
      },
      transferMode: "ReportEvents",
    });
    await body();
    await cdp.send("Tracing.end");
    await done.promise;
  } finally {
    await cdp.detach().catch(() => {});
  }
  return markedFrames(page, snapshots);
}

/** Wheel `scroller` down and back under the pointer, requiring every compositor
 *  Screenshot frame drawn meanwhile to show FOLLOWER_MARK at one offset from
 *  SUBJECT_MARK. */
export async function assertFollowsInEveryFrame(
  page: Page,
  scroller: string,
): Promise<void> {
  const readings = await compositorFrames(page, async () => {
    for (const delta of [40, 40, -40, -40]) {
      await page.mouse.wheel(0, delta);
      await scrollSettled(page, scroller);
    }
  });
  const detail = JSON.stringify(readings);
  expect(readings.length, detail).toBeGreaterThan(0);
  expect(
    readings.every(({ subject, follower }) => subject !== null && follower !== null),
    detail,
  ).toBe(true);
  expect(
    new Set(readings.map(({ subject }) => subject)).size,
    detail,
  ).toBeGreaterThanOrEqual(3);
  const offset = readings[0]!.follower! - readings[0]!.subject!;
  expect(
    readings.filter(
      ({ subject, follower, scale }) =>
        Math.abs(follower! - subject! - offset) > 2 * scale,
    ),
    detail,
  ).toEqual([]);
}
