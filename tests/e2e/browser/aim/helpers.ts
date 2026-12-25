/** Shared pages, readings and gestures for the modifier-aim and Design mode specs. */
import fs from "node:fs";
import path from "node:path";
import { expect, type Locator, type Page } from "playwright/test";
import type * as AnchoredBox from "../../../in_page/anchored_box.ts";
import type * as Anchors from "../../../in_page/anchors.ts";
import type * as Focus from "../../../in_page/focus.ts";
import type * as RenderAim from "../../../in_page/render_aim.ts";
import type * as ShownWindow from "../../../in_page/shown_window.ts";
import { inPage } from "../../harness/in-page.ts";
import { type Rgb, samplePng } from "../../harness/rings.ts";
import { leafPage, type ServedPage, type ServeFixture } from "../../harness/serve.ts";
import { exampleMediaDir, REPO_ROOT } from "../../harness/session.ts";
import { openPage, rendered, resized, select } from "../../harness/waits.ts";

export const renderAim = inPage<typeof RenderAim>("tests/in_page/render_aim.js");
export const anchorsInPage = inPage<typeof Anchors>("tests/in_page/anchors.js");
export const anchoredBox = inPage<typeof AnchoredBox>("tests/in_page/anchored_box.js");
export const shownWindow = inPage<typeof ShownWindow>("tests/in_page/shown_window.js");
const focusInPage = inPage<typeof Focus>("tests/in_page/focus.js");

export const COMMENT_BAR = ".lf-anchored-comment-box";
export const COMMENT_FIELD = ".lf-response-control";
export const LEGEND_BOX = ".lf-legend-box";

export const REPLAYED_PAGE = leafPage(
  "replayed",
  `
<h1 id="t">Rollout</h1>
<lf-group id="approach-decision" label="How should the schema migrate?"><h2 id="approach-decision-h">How should the schema migrate?</h2>
<lf-options id="approach">
  <lf-option id="opt-shim" label="Shim the old schema"><strong>Shim the old schema</strong> Fastest to ship.</lf-option>
  <lf-option id="opt-stage" label="Migrate in stages"><strong>Migrate in stages</strong> Table by table.</lf-option>
</lf-options></lf-group>
<lf-board id="work">
  <lf-column id="col-doing" label="Doing"><lf-card id="card-importer" label="Wire the importer"><strong>Wire the importer</strong></lf-card></lf-column>
  <lf-column id="col-done" label="Done"><lf-card id="card-notes" label="Draft the notes"><strong>Draft the notes</strong></lf-card></lf-column>
</lf-board>
`,
);

const markedId = (page: Page, mark: string): Promise<string | null> =>
  page.evaluate(
    (selector) => document.querySelector(selector)?.closest("[id]")?.id ?? null,
    mark,
  );

/** The id the aim's outline stands on, or null while nothing is aimed at. */
export const aimedId = (page: Page) => markedId(page, "[data-lf-aimed]");

/** The id the open comment's draft mark stands on. */
export const draftMarkId = (page: Page) => markedId(page, "[data-lf-mark~=pending]");

export const releaseFocus = (page: Page) => focusInPage.call("releaseFocus", page);

export async function expectDesignMode(page: Page, on = true): Promise<void> {
  if (on) await expect(page.locator(LEGEND_BOX).first()).toBeAttached();
  else await expect(page.locator(LEGEND_BOX)).toHaveCount(0);
}

/** The ✕ in the panel's row that ends the mode standing. */
export const modeExit = (page: Page) => page.locator(".lf-fp-row > .lf-fp-exit");

/** Serve `html`, open version 1 and size the window. */
export async function openSource(
  page: Page,
  serve: ServeFixture,
  html: string,
  width = 1200,
  height = 900,
) {
  const served = await serve(html);
  await openPage(page, served.url);
  await resized(page, width, height);
  return served;
}

/** The release-notes example and the pictures it names. */
export async function openReleaseNotes(
  page: Page,
  serve: ServeFixture,
  width: number,
  height: number,
): Promise<void> {
  const html = fs.readFileSync(
    path.join(REPO_ROOT, "examples", "release-notes.html"),
    "utf8",
  );
  const media = [...new Set(html.match(/media\/[\w.-]+/g))];
  const served = await serve(html, {
    files: Object.fromEntries(
      media.map((name) => [
        name,
        fs.readFileSync(path.join(exampleMediaDir(), path.basename(name))),
      ]),
    ),
  });
  await openPage(page, served.url);
  await resized(page, width, height);
}

export const altClick = (
  target: Locator,
  position?: { readonly x: number; readonly y: number },
) => target.click({ modifiers: ["Alt"], ...(position ? { position } : {}) });

/** Read the in-place comment field after an aimed press, typing `text` where given. */
export async function openCompactComment(page: Page, text?: string): Promise<Locator> {
  const bar = page.locator(COMMENT_BAR);
  const field = page.locator(COMMENT_FIELD);
  const draft = page.locator(`${COMMENT_BAR}-draft`);
  await expect(bar).toBeVisible();
  await expect(field).toBeVisible();
  await expect(field).toBeFocused();
  await expect(draft).toHaveCount(1);
  if (text !== undefined) {
    await page.keyboard.type(text);
    await expect(field).toHaveJSProperty("value", text);
    await expect(field).toBeFocused();
    await expect(bar).toBeVisible();
    await expect(draft).toHaveCount(1);
  }
  return field;
}

/** Drag a selection from the character at `from` through the one at `to` in the first
 *  text node of `target`. */
export async function dragWords(
  page: Page,
  target: Locator,
  from: number,
  to: number,
): Promise<void> {
  const [start, end] = await target.evaluate(
    (el, [first, last]) => {
      const box = (at: number) => {
        const range = document.createRange();
        range.setStart(el.firstChild!, at);
        range.setEnd(el.firstChild!, at + 1);
        return range.getBoundingClientRect();
      };
      const [a, b] = [box(first), box(last)];
      return [
        [a.left, a.top + a.height / 2],
        [b.right, b.top + b.height / 2],
      ] as const;
    },
    [from, to] as const,
  );
  await select(page, start, end);
}

/** Put `target`'s top at `top` in the window and let the page draw. */
export async function scrollTopTo(
  page: Page,
  target: Locator,
  top: number,
): Promise<void> {
  await target.evaluate(
    (node, at) =>
      scrollBy({ top: node.getBoundingClientRect().top - at, behavior: "instant" }),
    top,
  );
  await rendered(page);
}

export async function scrollIntoView(page: Page, target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  await rendered(page);
}

/** One DOM write `tests/write_watch.js` heard, by the step of the scroll it came in. */
export interface ScrollWrite {
  readonly step: number | null;
  readonly key: string;
  readonly type: string;
  readonly attribute: string | null;
  readonly target: readonly string[];
  /** The numbers of the nodes a child-list write added or removed. */
  readonly nodes?: readonly number[];
}

type WriteWindow = Window & {
  lfWrites?: ScrollWrite[] | null;
  lfWriteStep?: number | null;
};

/** The writes heard since the record was last started, ending it. */
export const takeWrites = (page: Page): Promise<ScrollWrite[]> =>
  page.evaluate(() => {
    const win = window as WriteWindow;
    const writes = win.lfWrites ?? [];
    win.lfWrites = null;
    return writes;
  });

/** Scroll the page by each of `steps`, waiting for every repaint a step queues, and
 *  return each DOM write the scroll caused. The pointer moves off the page's controls
 *  first, so the scroll brings nothing new under it. */
export async function scrollWrites(
  page: Page,
  steps: readonly number[],
): Promise<ScrollWrite[]> {
  await page.mouse.move(2, 300);
  await rendered(page);
  const start = await page.evaluate(() => {
    const win = window as WriteWindow;
    win.lfWrites = [];
    win.lfWriteStep = null;
    return document.scrollingElement!.scrollTop;
  });
  for (const [index, step] of steps.entries()) {
    await page.evaluate(
      ([at, by]) => {
        (window as WriteWindow).lfWriteStep = at;
        document.scrollingElement!.scrollBy(0, by);
      },
      [index, step] as const,
    );
    await rendered(page);
  }
  expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(
    start + steps.reduce((sum, step) => sum + step, 0),
  );
  return takeWrites(page);
}

/** Read every pixel of a whole-pixel `clip` of the window, row by row. */
export async function regionPixels(
  page: Page,
  clip: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  },
): Promise<readonly Rgb[]> {
  const points = Array.from(
    { length: clip.width * clip.height },
    (_, i) => [i % clip.width, Math.floor(i / clip.width)] as const,
  );
  return (await samplePng(page, await page.screenshot({ clip }), points)).pixels;
}

export const SELECT_HINT = ".lf-select-mode-hint";

/** Tab through the open Select mode until it announces a target `wanted` accepts, or
 *  comes round to one it announced before, and return what it said of each target. */
export async function walkTargets(
  page: Page,
  wanted: (words: string) => boolean = () => false,
): Promise<string[]> {
  const said = page.locator(".lf-live");
  const heard: string[] = [];
  for (;;) {
    const previous = (await said.textContent())!;
    await page.keyboard.press("Tab");
    await expect(said).not.toHaveText(previous);
    await expect(said).toHaveText(/^Hint .*Enter choose target$/);
    const words = (await said.textContent())!;
    if (heard.includes(words)) return heard;
    heard.push(words);
    if (wanted(words)) return heard;
  }
}

/** Walk Select mode to the target whose announcement holds `words`, and choose it. */
export async function chooseByKeyboard(page: Page, words: string): Promise<void> {
  const heard = await walkTargets(page, (said) => said.includes(words));
  expect(heard.at(-1), JSON.stringify(heard)).toContain(words);
  await page.keyboard.press("Enter");
}

/** The key that moves a native editor's caret to its line's end. Playwright sends End on
 *  macOS as scrolling to the document's end, which leaves the caret where it stood. */
export const LINE_END = process.platform === "darwin" ? "Meta+ArrowRight" : "End";

type Anchor = Parameters<typeof Anchors.resolved>[0];

/** The last comment the log admitted. */
export async function lastComment(
  served: ServedPage,
): Promise<
  Readonly<Record<string, unknown>> & { readonly id: string; readonly anchor: Anchor }
> {
  const comment = (await served.readEvents()).findLast((e) => e["kind"] === "comment");
  if (!comment) throw new Error("the log holds no comment");
  return { ...comment, id: String(comment["id"]), anchor: comment["anchor"] as Anchor };
}

/** Whether every legend box on screen stands a pixel outside what it names. */
export const legendStands = (): boolean =>
  [...document.querySelectorAll<HTMLElement>(".lf-legend-box")].every((box) => {
    const named = document.getElementById(box.dataset["lfFor"]!)!;
    let at = named.getBoundingClientRect();
    if (!at.width && !at.height) {
      const contents = document.createRange();
      contents.selectNodeContents(named);
      at = contents.getBoundingClientRect();
    }
    if (at.top < 0 || at.bottom > innerHeight) return true;
    if (box.style.display === "none") return false;
    const drawn = box.getBoundingClientRect();
    return (
      Math.abs(drawn.left + 1 - at.left) < 1.5 &&
      Math.abs(drawn.top + 1 - at.top) < 1.5 &&
      Math.abs(drawn.width - 2 - at.width) < 1.5 &&
      Math.abs(drawn.height - 2 - at.height) < 1.5
    );
  });

export const legendFor = (page: Page, id: string) =>
  page.locator(`${LEGEND_BOX}[data-lf-for="${id}"]`);

/** The ids the legend's boxes name, in document order. */
export const legendIds = (page: Page) =>
  page
    .locator(LEGEND_BOX)
    .evaluateAll((boxes: HTMLElement[]) => boxes.map((box) => box.dataset["lfFor"]!));

/** Turn Design mode on by its key, from nowhere on the page. */
export async function enterDesignMode(page: Page): Promise<void> {
  await releaseFocus(page);
  await page.keyboard.press("l");
  await expectDesignMode(page);
}
