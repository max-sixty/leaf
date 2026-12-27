/** The page these specs comment on, and readings of where the comment box and the card
 *  its comment becomes stand. */
import type { Browser, BrowserContextOptions, Locator, Page } from "playwright/test";
import type * as SendPlacement from "../../../in_page/render_send_placement.ts";
import { selectionField } from "../../harness/actions.ts";
import { expect } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, type ServedPage } from "../../harness/serve.ts";
import {
  openPage,
  rendered,
  scrollSettled,
  select,
  wordBox,
} from "../../harness/waits.ts";
import { MARGIN_EDITOR_ROOTS } from "../drafts/helpers.ts";
import { type Edges, readEdges } from "../margin/helpers.ts";

export const placement = inPage<typeof SendPlacement>(
  "tests/in_page/render_send_placement.js",
);

export const BOX = ".lf-anchored-comment-box";
export const FIELD = ".lf-response-control";
export const CARD = ".lf-margin-preview";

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

/** Open `served` in a window of its own size with motion reduced, keeping the editors'
 *  closed roots for `linesOf`. */
export async function openSized(
  browser: Pick<Browser, "newContext">,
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

/** Scroll `block`'s top to the fraction `at` of the window's height. */
export async function standAt(block: Locator, at: number): Promise<void> {
  await block.evaluate(
    (el, at) => scrollBy(0, el.getBoundingClientRect().top - innerHeight * at),
    at,
  );
  await rendered(block.page());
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

/** Comment on the finger's selection of `words` in `block`, from the panel's field. */
export async function tapOnWords(block: Locator, words: string): Promise<void> {
  await block.evaluate((el, words) => {
    const text = el.firstChild as Text;
    const start = text.data.indexOf(words);
    getSelection()!.setBaseAndExtent(text, start, text, start + words.length);
  }, words);
  await selectionField(block.page()).tap();
}

/** ⌥-click `target`, which opens the comment box on it whole. */
export const pointAt = (target: Locator): Promise<void> =>
  target.click({ modifiers: ["Alt"], position: { x: 40, y: 8 } });

export const boxEdges = (page: Page): Promise<Edges> => readEdges(page.locator(BOX));

/** Type `words` and read where the box stands once they are drawn. */
export async function typeInBox(page: Page, words: string): Promise<Edges> {
  await page.keyboard.insertText(words);
  await rendered(page);
  return boxEdges(page);
}

/** Send with Enter, or under a finger, whose Return starts a new line, with Comment. */
export const pressSend = (page: Page, touch: boolean): Promise<void> =>
  touch
    ? page.locator(BOX).getByRole("button", { name: "Comment", exact: true }).tap()
    : page.keyboard.press("Enter");

/** Read where the card stands once it is wholly shown. */
export async function shownCard(page: Page): Promise<Edges> {
  await expect(page.locator(CARD)).toHaveCSS("opacity", "1");
  await rendered(page);
  return readEdges(page.locator(CARD));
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

/** Wheel by `dy` under the pointer and wait until `scroller`, the document where null,
 *  has left where it stood and settled: the wheel's scroll can start late. */
export async function wheelBy(
  page: Page,
  scroller: string | null,
  dy: number,
): Promise<void> {
  const from = await page.evaluate(
    (selector) =>
      (selector ? document.querySelector(selector) : document.scrollingElement)!
        .scrollTop,
    scroller,
  );
  await page.mouse.wheel(0, dy);
  await page.waitForFunction(
    ([selector, was]) =>
      (selector ? document.querySelector(selector) : document.scrollingElement)!
        .scrollTop !== was,
    [scroller, from] as const,
  );
  await scrollSettled(page, scroller);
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

interface DrawnLine {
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
