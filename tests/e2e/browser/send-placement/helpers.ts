/** The page these specs comment on, and readings of where the comment box and the card
 *  its comment becomes stand. */
import type { Browser, BrowserContextOptions, Locator, Page } from "playwright/test";
import type * as SendPlacement from "../../../in_page/render_send_placement.ts";
import { expect } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, type ServedPage } from "../../harness/serve.ts";
import { openPage, rendered, select, wordBox } from "../../harness/waits.ts";
import { MARGIN_EDITOR_ROOTS } from "../drafts/helpers.ts";
import { type Edges, expectNear, readEdges } from "../margin/helpers.ts";

export const placement = inPage<typeof SendPlacement>(
  "tests/in_page/render_send_placement.js",
);

export const BOX = ".lf-anchored-comment-box";
export const FIELD = ".lf-response-control";
export const CARD = ".lf-margin-preview";

/** An answer that stands taller than it is wide in a card at its least width. */
export const LONG_ANSWER =
  "The plan pins the runner to one image so every step builds alike. ".repeat(9);

/** One line, wider than the box's least width and narrower than the measure. */
export const WIDENING = "Pin the runner to one image so every step builds alike.";

const LONG = [
  "The workflows currently replace the Actions working tree with PR code after",
  "trusted setup, so cleanup then needs local-action paths repaired before the next",
  "job can run. Repository setup runs separately from the agent, and Claude and",
  "Codex have different sandbox and shutdown paths, which means every change to one",
  "has to be mirrored by hand in the other. The runner checkout stays fixed while",
  "repository code moves into a disposable clone, and a trusted supervisor controls",
  "the whole run: setup, agent execution, process shutdown, then output collection.",
  "Nothing the agent writes survives the run except the outputs the supervisor",
  "collects, and the supervisor alone decides which of those reach the pull request.",
  "The setup and shutdown changes below incorporate the last two discussions, and",
  "the self-hosted rollout is the remaining decision.",
].join(" ");

export const PAGE = leafPage(
  "Send placement",
  `
<h1 id="title">Move the agent runs into one sandbox</h1>
<p id="lede">The workflow's checkout and separate setup step become one disposable
working copy and one sandboxed execution path.</p>
<p id="long">${LONG}</p>
<ol id="steps">
<li id="step-checkout">Change the workflows. In the review and mention templates,
remove the second checkout and the cleanup of restored local actions.</li>
<li id="step-workspace">Add workspace preparation, which resolves the pull request,
clones it, and writes the manifest the supervisor reads.</li>
<li id="step-runner">Keep one runner per job, so a failed run leaves nothing behind
for the next.</li>
</ol>
${"<p>A paragraph that gives the page its length.</p>\n".repeat(6)}`,
);

/** A paragraph at the window's right edge, with room for the box only left of it. */
export const EDGE_PAGE = leafPage(
  "At the edge",
  '<p id="first" style="position: fixed; top: 160px; right: 24px; width: 360px">' +
    "A short paragraph at the window's edge, with room to comment only left of it.</p>",
);

/** Rows enough to scroll any pane. */
export const FINDINGS = Array.from(
  { length: 60 },
  (_, n) => `<p>Finding ${n}: the export wrote tenant ${n} to its archive.</p>`,
).join("");

/** Open `served` in a window of its own size with motion reduced, keeping the editors'
 *  closed roots for `linesOf`. */
export async function openSized(
  browser: Browser,
  served: ServedPage,
  width: number,
  height: number,
  options?: BrowserContextOptions,
): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width, height },
    reducedMotion: "reduce",
    ...options,
  });
  await context.addInitScript(MARGIN_EDITOR_ROOTS);
  return openPage(await context.newPage(), served.url);
}

/** Drag across `words`' line inside `block`, which offers the comment box. */
export async function dragWords(block: Locator, words: string): Promise<void> {
  const at = await wordBox(block, words);
  const y = at.y + at.height / 2;
  await select(block.page(), [at.x + 1, y], [at.right - 1, y]);
}

/** Open the comment box on `words` inside `block`. */
export async function commentOnWords(block: Locator, words: string): Promise<void> {
  await dragWords(block, words);
  await block.page().locator(FIELD).click();
}

/** Open the comment box on words in PAGE's long paragraph. */
export async function commentOnLong(page: Page): Promise<void> {
  await commentOnWords(page.locator("#long"), "replace the Actions");
  await expect(page.locator(BOX)).toHaveAttribute("data-lf-placement", /./);
}

/** ⌥-click `target`, which opens the comment box on it whole. */
export const pointAt = (target: Locator): Promise<void> =>
  target.click({ modifiers: ["Alt"], position: { x: 40, y: 8 } });

export const boxEdges = (page: Page): Promise<Edges> => readEdges(page.locator(BOX));
export const cardEdges = (page: Page): Promise<Edges> => readEdges(page.locator(CARD));

/** Type `words` and read where the box stands once they are drawn. */
export async function typeInBox(page: Page, words: string): Promise<Edges> {
  await page.keyboard.insertText(words);
  await rendered(page);
  return boxEdges(page);
}

/** Read where the card stands once it is wholly shown. */
export async function shownCard(page: Page): Promise<Edges> {
  await expect(page.locator(CARD)).toHaveCSS("opacity", "1");
  await rendered(page);
  return cardEdges(page);
}

/** Send with Enter and read where the card opens. */
export async function sendFromBox(page: Page): Promise<Edges> {
  await page.keyboard.press("Enter");
  return shownCard(page);
}

/** Leave the card for its passage, dismiss it, and open it again from its marker. */
export async function reopenCard(page: Page): Promise<Edges> {
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.locator(CARD)).toBeHidden();
  await page.locator(".lf-margin-marker").click();
  return shownCard(page);
}

export const widthOf = ({ left, right }: Edges): number => right - left;

/** The widest a box or card stands (`--lf-thread-card`), in pixels. */
export const measureOf = (page: Page): Promise<number> =>
  page.evaluate(() =>
    parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue("--lf-thread-card"),
    ),
  );

/** Require `a` and `b` to stand between the same left and right edges. */
export function expectSameSides(a: Edges, b: Edges): void {
  expectNear(a.left, b.left, 0.5, { a, b });
  expectNear(a.right, b.right, 0.5, { a, b });
}

/** Require `rect` to stand wholly over or wholly under `block`. */
export function expectClearOf(rect: Edges, block: Edges): void {
  expect(
    rect.bottom <= block.top || rect.top >= block.bottom,
    JSON.stringify({ rect, block }),
  ).toBe(true);
}

/** The id of the newest comment on the log. */
export async function newestComment(served: ServedPage): Promise<string> {
  const comment = (await served.readEvents()).findLast(
    ({ kind }) => kind === "comment",
  );
  if (!comment) throw new Error("the log holds no comment");
  return String(comment["id"]);
}

/** Where a comment box's card will stand its first message: the box's frame reserves the
 *  card's head line above it (`--lf-card-line`). */
export const firstSlot = (page: Page): Promise<number> =>
  page
    .locator(BOX)
    .evaluate(
      (box) =>
        box.getBoundingClientRect().top +
        parseFloat(getComputedStyle(box).getPropertyValue("--lf-card-line")),
    );

export interface DrawnLine {
  readonly words: string;
  readonly width: number;
  readonly height: number;
}

/** The lines `node`'s words stand on, or those of the editor it hosts. */
export const linesOf = (node: Locator): Promise<DrawnLine[]> =>
  node.evaluate((el) => {
    const { marginEditorRoots } = window as Window & {
      marginEditorRoots?: WeakMap<Element, ShadowRoot>;
    };
    const root = marginEditorRoots?.get(el)?.querySelector(".cm-content") ?? el;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const lines: { words: string[]; top: number; box: DOMRect }[] = [];
    while (walker.nextNode()) {
      const text = walker.currentNode as Text;
      for (const word of text.data.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(text, word.index);
        range.setEnd(text, word.index + word[0].length);
        const box = range.getClientRects()[0]!;
        const line = lines.find(({ top }) => Math.abs(top - box.top) < 4);
        if (!line) {
          lines.push({ words: [word[0]], top: box.top, box });
          continue;
        }
        line.words.push(word[0]);
        const left = Math.min(line.box.left, box.left);
        line.box = new DOMRect(
          left,
          Math.min(line.box.top, box.top),
          Math.max(line.box.right, box.right) - left,
          Math.max(line.box.height, box.height),
        );
      }
    }
    return lines.map(({ words, box }) => ({
      words: words.join(" "),
      width: box.width,
      height: box.height,
    }));
  });
