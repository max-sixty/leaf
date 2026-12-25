/** Commenting with `c`: what a comment lands on, where its box opens, and how its
 *  keys type and send. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import type * as RaisedErrors from "../../../../dev/leaf_dev/in_page/raised_errors.ts";
import type * as Focus from "../../../in_page/focus.ts";
import type * as NavigationCommenting from "../../../in_page/navigation_commenting.ts";
import {
  openPanelThread,
  openQuestions,
  pageComment,
  panelField,
  storedDrafts,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { PANEL_PAGE } from "../../harness/pages.ts";
import { ringFaults, ringsDrawn } from "../../harness/rings.ts";
import { leafPage, LONG_PAGE } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  allowClipboard,
  draftControl,
  expectPanelSays,
  openPage,
  panelControl,
  panelSettled,
  panelView,
  rendered,
  resized,
  roundTrip,
  scrollSettled,
  select,
  sending,
  told,
  waitUntilReady,
} from "../../harness/waits.ts";
import { fieldPress } from "../drafts/helpers.ts";
import { expectQuestionsAnswered, suggestionControl } from "../projection/helpers.ts";
import { appendAgentReply, appendComment, VERDICT_FILES } from "../threads/support.ts";
import {
  DISCLOSED_PAGE,
  holdSelection,
  INLINE_PAGE,
  TARGETS_PAGE,
  WHERE_I_STAND_PAGE,
} from "./helpers.ts";

test.use({ watchShifts: false });

const focusInPage = inPage<typeof Focus>("tests/in_page/focus.js");
const commentingInPage = inPage<typeof NavigationCommenting>(
  "tests/in_page/navigation_commenting.js",
);
const scrollingInPage = inPage<{
  scrollGesture: (
    box: Element,
    by: number,
    frames: number,
  ) => Promise<readonly { scrolled: number; read: null }[]>;
}>("tests/in_page/scrolling.js");
const raisedErrors = inPage<typeof RaisedErrors>(
  "dev/leaf_dev/in_page/raised_errors.js",
);

const GESTURE_FRAMES = 24;
const ROOM_IN_THE_MARGIN = [1440, 900] as const;

const AN_ASK_THEN_READING = leafPage(
  "An ask, then reading",
  '<h1>An ask, then reading</h1><lf-group id="route" label="Which route?"><h2 id="route-h">Which route?</h2>' +
    '<lf-options id="routes">' +
    '<lf-option id="left">Take the left route</lf-option>' +
    '<lf-option id="right">Take the right route</lf-option>' +
    '</lf-options></lf-group><div style="height:4000px">Reading on</div>',
);

const A_TALL_ASK = AN_ASK_THEN_READING.replace(
  "</lf-options></lf-group>",
  '</lf-options><div style="height:3000px">Why each route</div></lf-group>',
);

const A_PARAGRAPH = leafPage(
  "A paragraph",
  '<h1>A paragraph</h1><p id="words">The words a comment is about.</p>',
);

const SQUEEZED_BOARD_PAGE = leafPage(
  "squeezed board",
  `<h1 id="t">Sprint</h1><lf-board id="crowd">${Array.from(
    { length: 8 },
    (_, i) =>
      `<lf-column id="sq-col-${i}" label="Lane ${i}"><lf-card id="sq-card-${i}" label="Perch ${i}">    <strong>Perch ${i}</strong> The warden has documented every reading she takes at dawn.</lf-card></lf-column>`,
  ).join("")}</lf-board>`,
);

const DECK_SLIDES: Readonly<Record<string, string>> = {
  intro: "<h2>Where we started</h2><p>Three teams shared one build pipeline.</p>",
  results: "<h2>What it bought</h2><p>Release lead time fell from nine days.</p>",
  chart:
    '<svg viewBox="0 0 200 100" width="400" height="200" role="img" ' +
    'aria-label="Lead time by quarter"><rect x="10" y="40" width="40" height="60">' +
    "</rect></svg>",
};

interface WordsBoxRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly right: number;
}

/** First drawn line box of `words` inside `selector` (walking text nodes across inline elements). */
async function wordsBox(
  page: Page,
  selector: string,
  words: string,
): Promise<WordsBoxRect> {
  return page.locator(selector).evaluate((root, sought: string) => {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes: { node: Text; start: number; end: number }[] = [];
    let full = "";
    for (let current = walk.nextNode(); current; current = walk.nextNode()) {
      const node = current as Text;
      const start = full.length;
      full += node.data;
      nodes.push({ node, start, end: full.length });
    }
    const at = full.indexOf(sought);
    if (at < 0) throw new Error(`no words ${JSON.stringify(sought)} in ${root.id}`);
    const endAt = at + sought.length;
    const locate = (offset: number) => {
      for (const entry of nodes) {
        if (offset <= entry.end) return [entry.node, offset - entry.start] as const;
      }
      const last = nodes.at(-1)!;
      return [last.node, last.node.length] as const;
    };
    const [sn, so] = locate(at);
    const [en, eo] = locate(endAt);
    const range = document.createRange();
    range.setStart(sn, so);
    range.setEnd(en, eo);
    const rects: DOMRect[] = [];
    for (const { node } of nodes) {
      if (!range.intersectsNode(node)) continue;
      const part = document.createRange();
      part.setStart(node, node === range.startContainer ? range.startOffset : 0);
      part.setEnd(node, node === range.endContainer ? range.endOffset : node.length);
      rects.push(...[...part.getClientRects()].filter((b) => b.width));
    }
    const first = rects[0];
    if (!first) throw new Error(`no drawn rects for ${JSON.stringify(sought)}`);
    return {
      x: first.x,
      y: first.y,
      width: first.width,
      height: first.height,
      right: first.right,
    };
  }, words);
}

async function wordAt(
  page: Page,
  selector: string,
  word: string,
): Promise<{ readonly x: number; readonly y: number }> {
  const box = await wordsBox(page, selector, word);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

interface AxeViolation {
  readonly id: string;
  readonly impact: string;
}

let cachedAxeScript: string | undefined;
function getAxeScript(): string {
  if (cachedAxeScript !== undefined) return cachedAxeScript;
  const libDir = path.join(REPO_ROOT, ".venv", "lib");
  for (const entry of fs.readdirSync(libDir)) {
    const candidate = path.join(
      libDir,
      entry,
      "site-packages/axe_playwright_python/axe.min.js",
    );
    if (fs.existsSync(candidate)) {
      cachedAxeScript = fs.readFileSync(candidate, "utf8");
      return cachedAxeScript;
    }
  }
  throw new Error(`axe.min.js not found under ${libDir}`);
}

async function seriousAxeViolations(page: Page): Promise<AxeViolation[]> {
  await page.evaluate(getAxeScript());
  return page.evaluate(async () => {
    type AxeRun = (
      d: Document,
      o: Record<string, unknown>,
    ) => Promise<{ violations: AxeViolation[] }>;
    const { violations } = await (
      window as unknown as { axe: { run: AxeRun } }
    ).axe.run(document, {
      runOnly: {
        type: "tag",
        values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"],
      },
      resultTypes: ["violations"],
      iframes: false,
      rules: { "scrollable-region-focusable": { enabled: false } },
    });
    return violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  });
}

interface WriteRecord {
  readonly key: string;
  readonly type: string;
  readonly attribute?: string | null;
  readonly target: readonly string[];
  readonly step: number;
}

interface WriteWatchWindow extends Window {
  lfWrites?: WriteRecord[] | null;
}

async function gestureWrites<Read>(
  page: Page,
  by: number,
  gesture?: (
    box: Locator,
    delta: number,
    frames: number,
  ) => Promise<readonly { scrolled: number; read: Read }[]>,
): Promise<{
  readonly writes: readonly WriteRecord[];
  readonly frames: number;
  readonly samples: readonly { scrolled: number; read: Read }[];
}> {
  const box = page.locator(":root");
  await page.mouse.move(2, 300);
  await rendered(page);
  const start = await box.evaluate((el) => el.scrollTop);
  const samples = gesture
    ? await gesture(box, by, GESTURE_FRAMES)
    : ((await scrollingInPage.call(
        "scrollGesture",
        box,
        by,
        GESTURE_FRAMES,
      )) as readonly { scrolled: number; read: Read }[]);
  await rendered(page);
  const after = await box.evaluate((el) => el.scrollTop);
  expect(Math.abs(after - (start + by))).toBeLessThanOrEqual(1);
  const writes = await page.evaluate(() => {
    const win = window as WriteWatchWindow;
    const w = win.lfWrites ?? [];
    win.lfWrites = null;
    return w;
  });
  return { writes, frames: GESTURE_FRAMES, samples };
}

function scrollFollowers(writes: readonly WriteRecord[], frames: number): string[] {
  const byKey = new Map<string, WriteRecord[]>();
  for (const w of writes) {
    const list = byKey.get(w.key) ?? [];
    list.push(w);
    byKey.set(w.key, list);
  }
  const found: string[] = [];
  for (const list of byKey.values()) {
    const first = list[0]!;
    const steps = new Set(list.map((w) => w.step));
    if (steps.size > Math.max(2, frames / 3)) {
      found.push(
        `${first.type} ${first.attribute ?? ""} on ${first.target.join(" > ")} follows the scroll, written on ${steps.size} steps`,
      );
    }
  }
  return found;
}

async function showDone(page: Page): Promise<void> {
  const heading = page
    .locator(panelView("work-list"))
    .locator('[data-lf-walk-key^="group:done:"]');
  if ((await heading.getAttribute("aria-expanded")) !== "true") {
    await heading.click();
  }
  await panelSettled(page, true, "work-list");
}

test("reactionless other responses can turn the compact field into a suggestion", async ({
  page,
  serve,
}) => {
  const served = await serve(INLINE_PAGE, {
    files: { "page/registry.json": JSON.stringify({ $reactions: { emoji: [] } }) },
  });
  await openPage(page, served.url);
  await page.locator("#p").click({ clickCount: 3 });
  const box = page.locator(".lf-response-control");
  await expect(page.locator(".lf-anchored-comment-box")).toBeVisible();
  await expect(box).not.toBeFocused();
  await expect(box).toHaveAttribute("placeholder", "Comment… c");

  await page.keyboard.press("c");
  await expect(box).toBeFocused();
  await expect(box).toHaveAttribute("placeholder", /^Comment… .*⏎$/);
  const send = page.locator(
    ".lf-anchored-comment-box-draft leaf-composition-field > .lf-compose-field > .lf-compose-submit",
  );
  await expect(send.locator('svg[data-lf-icon="send"]')).toHaveCount(1);
  const fieldBox = (await box.boundingBox())!;
  const action = page
    .locator(".lf-compose-field")
    .getByRole("button", { name: "Other responses", exact: true });
  const sendBox = (await action.boundingBox())!;
  expect(sendBox.x).toBeGreaterThan(fieldBox.x);
  expect(sendBox.x + sendBox.width).toBeLessThan(fieldBox.x + fieldBox.width);
  expect(sendBox.y).toBeGreaterThan(fieldBox.y);
  expect(sendBox.y + sendBox.height).toBeLessThan(fieldBox.y + fieldBox.height);
  await expect(send).toHaveAttribute("aria-label", "Comment");

  await page.keyboard.press("Tab");
  const choices = page.locator(".lf-anchored-comment-box");
  const suggest = choices.locator(".lf-anchored-comment-box-suggest");
  await expect(choices).toBeVisible();
  await expect(suggest).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(box).toBeFocused();
  await expect(box).toHaveAttribute("placeholder", /^Replacement text .*⏎$/);
  await expect(send).toHaveAttribute("aria-label", "Suggest");
  expect(await box.evaluate((el) => (el as HTMLInputElement).value)).toContain(
    "A paragraph carrying bold text and emphasis inside it",
  );
  await rendered(page);
  await expect(box).toHaveAttribute("placeholder", /^Replacement text .*⏎$/);

  await page.keyboard.press("Tab");
  await expect(suggest).toBeFocused();
  await expect(suggest.locator('svg[data-lf-icon="comment"]')).toBeVisible();
  await expect(suggest).toHaveAttribute("aria-label", "Comment");
});

test("a passage selection keeps native copy and context menu", async ({
  browser,
  serve,
}) => {
  const served = await serve(INLINE_PAGE);
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  await allowClipboard(context);
  const page = await openPage(await context.newPage(), served.url);

  const paragraph = page.locator("#p");
  await paragraph.click({ clickCount: 3 });
  await expect(page.locator(".lf-anchored-comment-box")).toBeVisible();

  const selected = await page.evaluate(() => getSelection()?.toString() ?? "");
  expect(selected).toContain("A paragraph carrying");
  const isMac = await page.evaluate(() =>
    /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent),
  );
  await page.keyboard.press(isMac ? "Meta+c" : "Control+c");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(selected);

  await page.evaluate(() => {
    const win = window as Window & {
      lfContextMenu?: { prevented: boolean; selection: string } | null;
    };
    win.lfContextMenu = null;
    document.addEventListener(
      "contextmenu",
      (event) => {
        setTimeout(() => {
          win.lfContextMenu = {
            prevented: event.defaultPrevented,
            selection: getSelection()?.toString() ?? "",
          };
        });
      },
      { capture: true, once: true },
    );
  });
  await paragraph.click({ button: "right" });
  await page.waitForFunction(
    () => (window as Window & { lfContextMenu?: unknown }).lfContextMenu !== null,
  );
  expect(
    await page.evaluate(
      () => (window as Window & { lfContextMenu?: unknown }).lfContextMenu,
    ),
  ).toEqual({ prevented: false, selection: selected });
});

test("comment enters the selected passage's field and takes its letters", async ({
  page,
  serve,
}) => {
  const served = await serve(TARGETS_PAGE);
  await served.publish(2, TARGETS_PAGE, "two");
  await openPage(page, served.url);
  const helpEl = page.locator(".lf-command-reference");

  await page.keyboard.press("?");
  await expect(helpEl).toContainText("Comment on the page");
  await page.keyboard.press("Escape");

  const box = (await page.locator("#prose").boundingBox())!;
  await select(
    page,
    [box.x + 1, box.y + 4],
    [box.x + box.width - 1, box.y + box.height - 4],
    12,
  );
  const field = page.locator(".lf-response-control");
  await expect(page.locator(".lf-anchored-comment-box")).toBeVisible();
  await expect(field).not.toBeFocused();

  const selected = await page.evaluate(() => getSelection()?.toString() ?? "");
  await page.keyboard.press("/");
  await expect(page.getByRole("searchbox", { name: "Search page text" })).toBeFocused();
  await expect(page.locator(".lf-anchored-comment-box")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.locator(".lf-anchored-comment-box")).toBeHidden();

  await page.keyboard.press("g");
  await page.keyboard.press("v");
  await page.waitForFunction(
    (expected: string) => getSelection()?.toString() === expected,
    selected,
  );
  await page.keyboard.press("c");
  await expect(field).toBeFocused();
  await page.keyboard.press("c");
  await expect(field).toHaveJSProperty("value", "c");
  await page.keyboard.type("?");
  await expect(field).toHaveJSProperty("value", "c?");
  await page.keyboard.press("Escape");
  await focusInPage.call("releaseFocus", page);

  await page.keyboard.press("g");
  await page.keyboard.press("Shift+v");
  await expect(page.locator(panelView("versions"))).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(panelView("versions"))).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator(panelView("menu"))).toHaveCount(0);

  await page.keyboard.press("?");
  await expect(helpEl).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(helpEl).toBeHidden();

  await page.locator("#fig svg").click({ modifiers: ["Alt"] });
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute("aria-label", /figure/);
  await page.keyboard.press("Escape");
});

test("leaving a passage's field for another target or its holding element drops c from the passage", async ({
  page,
  serve,
}) => {
  const html = TARGETS_PAGE.replace(
    '<p id="prose">',
    '<p id="prose" tabindex="0">',
  ).replace("</main>", '<p><a id="later" href="#t">Later</a></p></main>');
  await openPage(page, (await serve(html)).url);
  const field = page.locator(".lf-response-control");

  await test.step("leaving for another link removes c and c comments on the link", async () => {
    const box = (await page.locator("#prose").boundingBox())!;
    await select(
      page,
      [box.x + 1, box.y + 4],
      [box.x + box.width - 1, box.y + box.height - 4],
      12,
    );
    await expect(field).toHaveAttribute("placeholder", "Comment… c");
    await page.keyboard.press("c");
    await expect(field).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(page.locator("#later")).toBeFocused();
    await expect(field).toHaveAttribute("aria-label", /A paragraph/);
    await expect(field).toHaveAttribute("placeholder", "Comment…");
    await page.keyboard.press("c");
    await expect(field).toBeFocused();
    await expect(field).toHaveAttribute("aria-label", /Later/);
    await page.keyboard.press("Escape");
  });

  await test.step("standing on the element holding a drafted passage comments on the element", async () => {
    const word = await wordAt(page, "#prose", "paragraph");
    await page.mouse.dblclick(word.x, word.y);
    await expect(field).toHaveAttribute("placeholder", "Comment… c");
    await page.keyboard.press("c");
    await expect(field).toBeFocused();
    await page.keyboard.type("Only this word");
    await page.keyboard.press("Shift+Tab");
    await expect(page.locator("#later")).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(page.locator("#prose")).toBeFocused();
    const passage = (await field.getAttribute("aria-label"))!;
    await page.keyboard.press("c");
    await expect(field).toBeFocused();
    await expect(field).not.toHaveAttribute("aria-label", passage);
  });
});

test("pointer presses and drags while selecting words take c from stale boxes", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(TARGETS_PAGE)).url);
  const field = page.locator(".lf-response-control");
  const comment = page.locator('.lf-fp-field leaf-text[name="comment"]');

  await test.step("a press dropping selected words takes c from their field", async () => {
    const prose = (await page.locator("#prose").boundingBox())!;
    const heading = (await page.locator("#t").boundingBox())!;
    const y = heading.y + heading.height / 2;

    const selectProse = async () => {
      await select(
        page,
        [prose.x + 1, prose.y + 4],
        [prose.x + prose.width - 1, prose.y + prose.height - 4],
        12,
      );
      await expect(field).toHaveAttribute("placeholder", "Comment… c");
      await page.mouse.move(heading.x + 1, y);
      await page.mouse.down();
      await expect(field).toHaveAttribute("placeholder", "Comment…");
    };

    await selectProse();
    await page.keyboard.press("c");
    await expect(comment).toBeFocused();
    await page.mouse.up();
    await page.keyboard.press("Escape");
    await expect(comment).not.toBeFocused();

    await selectProse();
    await page.mouse.move(heading.x + heading.width - 1, y, { steps: 8 });
    await page.waitForFunction(() => String(getSelection()).includes("Targets"));
    await expect(field).toHaveAttribute("placeholder", "Comment…");
    await page.keyboard.press("c");
    await expect(field).toBeFocused();
    await expect(field).toHaveAttribute("aria-label", /Targets/);
    await page.mouse.up();
    await page.keyboard.press("Escape");
  });

  await test.step("a drag still selecting words shows c on no box", async () => {
    const word = await wordsBox(page, "#prose", "paragraph");
    const y = Math.floor(word.y + word.height / 2);
    await page.mouse.dblclick(word.x + word.width / 2, y);
    await expect(field).toHaveAttribute("placeholder", "Comment… c");
    const spaced = await wordsBox(page, "#prose", " paragraph");
    await holdSelection(page, [spaced.x + 1, y], [word.right - 0.25, y], {
      steps: 1,
      frameThePress: true,
    });
    await page.waitForFunction(() => String(getSelection()) === " paragraph");
    await rendered(page);
    await expect(field).toBeVisible();
    await expect(field).toHaveAttribute("aria-label", /“paragraph”/);
    await expect(field).toHaveAttribute("placeholder", "Comment…");
    const far = await wordAt(page, "#prose", "enough");
    await page.mouse.move(far.x, y, { steps: 4 });
    await page.waitForFunction(() => String(getSelection()).includes("with"));
    await rendered(page);
    await expect(field).toBeVisible();
    await expect(field).toHaveAttribute("placeholder", "Comment…");
    await expect(panelField(page)).not.toHaveAttribute("placeholder", /Comment… c/);
    await page.keyboard.press("c");
    await expect(field).toBeFocused();
    await expect(field).toHaveAttribute("aria-label", /“paragraph with en/);
    await page.mouse.up();
    await page.keyboard.press("Escape");
  });

  await test.step("a drag from a lone space into words takes c from the page field", async () => {
    const word = await wordsBox(page, "#prose", "paragraph");
    const y = Math.floor(word.y + word.height / 2);
    const spaced = await wordsBox(page, "#prose", " paragraph");
    await holdSelection(page, [spaced.x + 1, y], [word.x + 1, y], { steps: 2 });
    await page.waitForFunction(() => String(getSelection()) === " ");
    await rendered(page);
    await expectPanelSays(page, "Comment… c");
    await page.mouse.move(word.right + 1, y, { steps: 4 });
    await page.waitForFunction(() => String(getSelection()) === " paragraph");
    await rendered(page);
    await expect(panelField(page)).not.toHaveAttribute("placeholder", /Comment… c/);
    await page.keyboard.press("c");
    await expect(field).toBeFocused();
    await expect(field).toHaveAttribute("aria-label", /“paragraph”/);
    await page.mouse.up();
  });
});

test("pointer presses and drags over restored words withdraw the panel offer", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(TARGETS_PAGE)).url);

  await test.step("a press dropping restored words withdraws the panel offer", async () => {
    const prose = (await page.locator("#prose").boundingBox())!;
    const caption = (await page.locator("#fig figcaption").boundingBox())!;
    await select(
      page,
      [prose.x + 1, prose.y + 4],
      [prose.x + prose.width - 1, prose.y + prose.height - 4],
      12,
    );
    await page.keyboard.press("Escape");
    await expect(page.locator(".lf-anchored-comment-box")).toBeHidden();
    await page.keyboard.press("g");
    await page.keyboard.press("v");
    await expectPanelSays(page, "A paragraph");
    await page.mouse.move(caption.x + 1, caption.y + caption.height / 2);
    await page.mouse.down();
    await expectPanelSays(page, "A paragraph", false);
    await page.keyboard.press("c");
    await expect(page.locator('.lf-fp-field leaf-text[name="comment"]')).toBeFocused();
    await expect(page.locator(".lf-anchored-comment-box")).toBeHidden();
    await page.mouse.up();
    await page.keyboard.press("Escape");
  });

  await test.step("a Shift-press still selecting words offers none in the panel", async () => {
    const word = await wordAt(page, "#prose", "paragraph");
    await page.mouse.dblclick(word.x, word.y);
    await expect(page.locator(".lf-response-control")).toHaveAttribute(
      "placeholder",
      "Comment… c",
    );
    await page.keyboard.press("Escape");
    await expect(page.locator(".lf-anchored-comment-box")).toBeHidden();
    await page.keyboard.press("g");
    await page.keyboard.press("v");
    await expectPanelSays(page, "paragraph");
    const far = await wordAt(page, "#prose", "select");
    await page.keyboard.down("Shift");
    await page.mouse.move(far.x, far.y);
    await page.mouse.down();
    await page.keyboard.up("Shift");
    await expectPanelSays(page, "paragraph", false);
    const near = await wordAt(page, "#prose", "enough");
    await page.mouse.move(near.x, near.y, { steps: 6 });
    await expectPanelSays(page, "words in it", false);
    await page.keyboard.press("c");
    const field = page.locator(".lf-response-control");
    await expect(field).toBeFocused();
    await expect(field).toHaveAttribute("aria-label", /“paragraph with en/);
    await page.mouse.up();
  });
});

test("submit shortcuts activate the controls that promise the action", async ({
  page,
  serve,
}) => {
  const html = TARGETS_PAGE.replace(
    "</main>",
    '<lf-draft id="plan"><pre>Ship it.</pre></lf-draft></main>',
  );
  await openPage(page, (await serve(html)).url);

  const box = (await page.locator("#prose").boundingBox())!;
  await select(
    page,
    [box.x + 1, box.y + 4],
    [box.x + box.width - 1, box.y + box.height - 4],
    12,
  );
  const anchoredDraft = page.locator(".lf-anchored-comment-box-draft");
  const field = page.locator(".lf-response-control");
  await expect(page.locator(".lf-anchored-comment-box")).toBeVisible();
  await expect(field).not.toBeFocused();
  await page.keyboard.press("c");
  await expect(field).toBeFocused();
  await writeField(field, "Send through the compact control.");
  await page.keyboard.press("Shift+Enter");
  await expect(field).toHaveJSProperty("value", "Send through the compact control.\n");
  await expect(field).toHaveAttribute(
    "aria-keyshortcuts",
    "Enter Meta+Enter Control+Enter",
  );
  await sending(page, "the anchored comment box shortcut", () =>
    page.keyboard.press("Enter"),
  );
  await expect(anchoredDraft).toBeHidden();
  await expect(page.locator(".lf-margin-preview .lf-page-thread")).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.locator(".lf-margin-preview")).toBeHidden();

  await draftControl(page, "edit", "plan").click();
  const editor = page.locator("#plan leaf-text");
  await writeField(editor, "Save through the visible control.");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("Keep the second line.");
  await expect(editor).toHaveJSProperty(
    "value",
    "Save through the visible control.\nKeep the second line.",
  );
  await expect(editor).toHaveAttribute(
    "aria-keyshortcuts",
    "Meta+s Control+s Meta+Enter Control+Enter Escape",
  );
  await sending(page, "the draft shortcut", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  await expect(page.locator("#plan .lf-draft-body")).toContainText(
    "Keep the second line.",
  );
  await roundTrip(page);
});

test("touch return keeps newlines until the user taps submit", async ({
  browser,
  serve,
}) => {
  const html = TARGETS_PAGE.replace(
    "</main>",
    '<lf-draft id="plan"><pre>Ship it.</pre></lf-draft></main>',
  );
  const served = await serve(html);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  const page = await openPage(await context.newPage(), served.url);
  expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);

  const field = await pageComment(page);
  await writeField(field, "First paragraph");
  await field.press("Enter");
  await field.type("Second paragraph");
  await expect(field).toHaveJSProperty("value", "First paragraph\nSecond paragraph");
  await expect(field).toHaveAttribute(
    "aria-keyshortcuts",
    "Meta+Enter Control+Enter Meta+Shift+s Control+Shift+s",
  );
  await expect(field).toBeVisible();
  await sending(page, "the touch comment", () =>
    field.locator("xpath=..").locator(".lf-compose-submit").click(),
  );

  await draftControl(page, "edit", "plan").click();
  const editor = page.locator("#plan leaf-text");
  await writeField(editor, "First paragraph");
  await editor.press("Enter");
  await editor.type("Second paragraph");
  await expect(editor).toHaveJSProperty("value", "First paragraph\nSecond paragraph");
  await expect(editor).toHaveAttribute(
    "aria-keyshortcuts",
    "Meta+s Control+s Meta+Enter Control+Enter Escape",
  );
  await sending(page, "the touch draft", () =>
    draftControl(page, "save", "plan").click(),
  );
  await expect(page.locator("#plan .lf-draft-body")).toContainText("Second paragraph");
});

test("c comments on what the user is located in", async ({ page, serve }) => {
  await openPage(page, (await serve(WHERE_I_STAND_PAGE)).url);
  const comment = page.locator('.lf-fp-field leaf-text[name="comment"]');

  const drop = async () => {
    if (
      (await page.locator(".lf-anchored-comment-box-draft").count()) > 0 ||
      (await page.locator('.lf-fp-field leaf-text[name="comment"]:focus').count()) > 0
    ) {
      await page.keyboard.press("Escape");
    }
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  };

  await page.keyboard.press("c");
  await expect(comment).toBeFocused();
  await drop();

  await page.keyboard.press("q");
  await expect(page.locator("#shape-decision")).toHaveAttribute(
    "data-lf-question",
    "1",
  );
  await page.keyboard.press("c");
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
  await expect(page.locator(".lf-anchored-comment-box-draft")).toContainText(
    "group · Which material?",
  );
  await drop();

  await page.locator("#settled .lf-settled").focus();
  await page.keyboard.press("c");
  await expect(page.locator(".lf-anchored-comment-box-draft")).toContainText(
    "Should we keep it?",
  );
  await drop();

  await rendered(page);
  const rewriteAction = suggestionControl(page, "sug-window", "accept");
  await rewriteAction.focus();
  await expect(rewriteAction).toBeFocused();
  await expect(page.locator("#sug-window")).toHaveAttribute("data-lf-question", "1");
  await page.keyboard.press("c");
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
  await expect(page.locator(".lf-anchored-comment-box-draft")).toContainText("rewrite");
  await drop();

  for (const expectedId of ["sh-steel", "st-keep"] as const) {
    await drop();
    await rendered(page);
    if (expectedId === "st-keep") {
      const settled = page.locator("#settled .lf-settled");
      await settled.click();
      await expect(settled).toHaveAttribute("aria-expanded", "true");
    }
    const link = page.locator(`#${expectedId} a`);
    await link.focus();
    await expect(link).toBeFocused();
    await page.keyboard.press("c");
    await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
    const quote = await page.evaluate(
      () =>
        document.querySelector(".lf-anchored-comment-box-draft blockquote")
          ?.textContent ?? "",
    );
    expect(quote.startsWith("§ option · ")).toBe(true);
    await drop();
  }

  await rendered(page);
  const passageLink = page.locator("#p1 a");
  await passageLink.focus();
  await expect(passageLink).toBeFocused();
  await page.keyboard.press("c");
  await expect(page.locator(".lf-anchored-comment-box-draft")).toContainText(
    "paragraph",
  );
});

test("resting box beside a target opens, hides when narrow or scrolled away, and keeps its ring over errors", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(AN_ASK_THEN_READING)).url);
  await resized(page, ...ROOM_IN_THE_MARGIN);
  const rest = page.locator(".lf-anchored-comment-box-rest");
  const press = fieldPress(page);
  const comment = page.locator('.lf-fp-field leaf-text[name="comment"]');

  await test.step("where c goes shows before the press", async () => {
    await expect(press.locator(".lf-compose-press-word")).toHaveText("Next question");
    await expect(press.locator("kbd")).toHaveText("q");
    await expect(rest).toBeHidden();

    await page.keyboard.press("q");
    await expect(rest).toBeVisible();
    await expect(rest.locator("kbd")).toHaveText("c");
    await expect(rest).toHaveAccessibleName("Comment…");
    await expect(page.locator(".lf-anchored-comment-box-draft")).toHaveCount(0);
    const resting = (await rest.boundingBox())!;
    const entry = (await page
      .locator('.lf-margin-entry[data-lf-kinds~="question"]')
      .boundingBox())!;
    expect(resting.y).toBeLessThan(entry.y + entry.height);
    const onTop = await page.evaluate(
      ([x, y]: readonly [number, number]) =>
        Boolean(
          document.elementFromPoint(x, y)?.closest(".lf-anchored-comment-box-rest"),
        ),
      [entry.x + entry.width / 2, (resting.y + entry.y + entry.height) / 2] as const,
    );
    expect(onTop).toBe(true);

    await page.keyboard.press("c");
    await expect(page.locator(".lf-response-control")).toBeFocused();
    await expect(rest).toBeHidden();
    expect(
      await page.locator(".lf-anchored-comment-box .lf-compose-field").boundingBox(),
    ).toEqual(resting);

    await page.keyboard.press("Escape");
    await expect(page.locator("#route")).toBeFocused();
    await expect(rest).toBeVisible();
    expect(await rest.boundingBox()).toEqual(resting);

    await page.keyboard.press("Escape");
    await expect(page.locator("#route")).not.toBeFocused();
    await expect(rest).toBeHidden();
  });

  await test.step("a press on the resting box opens it beside its target", async () => {
    await page.keyboard.press("q");
    await rest.click();
    await expect(page.locator(".lf-response-control")).toBeFocused();
    await expect(page.locator(".lf-anchored-comment-box-draft")).toContainText(
      "Which route?",
    );
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
  });

  await test.step("with no room beside its target the box waits for c", async () => {
    await resized(page, 700, 800);
    await page.keyboard.press("q");
    await expect(page.locator("#route")).toBeFocused();
    await expect(page.locator(".lf-anchored-comment-box")).toBeHidden();
    await expect(rest).toBeHidden();
    await page.keyboard.press("c");
    await expect(page.locator(".lf-response-control")).toBeFocused();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await resized(page, ...ROOM_IN_THE_MARGIN);
  });

  await test.step("scrolling away from focus hides the box and sends c to the page", async () => {
    const scroll = async (down: boolean) => {
      await page.mouse.move(400, 400);
      await page.mouse.wheel(0, down ? 3000 : -3000);
      await page.waitForFunction(
        (goingDown: boolean) => (goingDown ? scrollY > 2000 : scrollY === 0),
        down,
      );
      await scrollSettled(page);
    };

    await page.keyboard.press("q");
    await expect(rest).toBeVisible();
    await scroll(true);
    await expect(page.locator("#route")).not.toBeInViewport();
    await expect(page.locator("#route")).toBeFocused();
    await expect(rest).toBeHidden();

    await scroll(false);
    await expect(rest).toBeVisible();

    await scroll(true);
    const away = await page.evaluate(() => scrollY);
    await page.keyboard.press("c");
    await expect(comment).toBeFocused();
    expect(await page.evaluate(() => scrollY)).toBe(away);
    await page.keyboard.press("Escape");
    await expect(comment).not.toBeFocused();
    await rendered(page);
    expect(await page.evaluate(() => scrollY)).toBe(away);
    await scroll(false);
  });

  await test.step("an open comment box's ring stands over an error about it", async () => {
    await page.keyboard.press("q");
    await page.keyboard.press("c");
    const field = page.locator(".lf-response-control");
    await expect(field).toBeFocused();
    await raisedErrors.call("raiseAbout", field, "Draft kept; can't be edited here");
    await expect(
      page.locator(".lf-anchored-comment-box .lf-compose-error"),
    ).toBeVisible();
    await rendered(page);
    const drawn = await ringsDrawn(page);
    expect(drawn.some((seen) => seen.who.includes("lf-compose-field"))).toBe(true);
    expect(ringFaults(drawn, "under an error")).toEqual([]);
  });
});

test("resting box keeps draft words and becomes the frame of the card it sends", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(AN_ASK_THEN_READING)).url);
  await resized(page, ...ROOM_IN_THE_MARGIN);
  const rest = page.locator(".lf-anchored-comment-box-rest");
  const words = rest.locator(".lf-compose-placeholder-words");
  const field = page.locator(".lf-response-control");

  await test.step("kept draft words show plain, truncated before c, and pass axe", async () => {
    const typed =
      "Take the **left** one, since the right one waits on a lock that the other " +
      "write holds for the whole of its read.";
    const said = typed.replaceAll("**", "");
    await page.keyboard.press("q");
    await page.keyboard.press("c");
    await page.keyboard.type(typed);
    await page.keyboard.press("Escape");
    await expect(page.locator("#route")).toBeFocused();
    await expect(words).toHaveText(said);
    await expect(rest.locator(".lf-compose-placeholder")).toHaveCSS(
      "font-style",
      "normal",
    );
    const key = rest.locator("kbd");
    await expect(key).toHaveText("c");
    const keyBox = (await key.boundingBox())!;
    const restBox = (await rest.boundingBox())!;
    expect(keyBox.x + keyBox.width).toBeLessThanOrEqual(restBox.x + restBox.width);
    expect(await words.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);

    await rest.hover();
    await expect(rest).toHaveAttribute("title", said);
    expect(await seriousAxeViolations(page)).toEqual([]);

    await page.keyboard.press("c");
    await expect(field).toBeFocused();
    await expect(field).toHaveJSProperty("value", typed);
  });

  await test.step("sending turns the box into its card frame with matching dimensions", async () => {
    await writeField(field, "Take the left one");
    const box = (await page
      .locator(".lf-anchored-comment-box .lf-compose-field")
      .boundingBox())!;

    await page.keyboard.press("Enter");
    const card = page.locator(".lf-margin-preview");
    const reply = card.locator(".lf-thread-reply .lf-compose-field");
    await expect(reply).toBeVisible();
    const frame = (await card.boundingBox())!;
    const replyBox = (await reply.boundingBox())!;
    expect(Math.abs(box.x - frame.x)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(box.width - frame.width)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(box.height - 2 - replyBox.height)).toBeLessThanOrEqual(0.5);
  });
});

test("the box waits beside a control with another to its right", async ({
  page,
  serve,
}) => {
  const radios = Array.from(
    { length: 5 },
    (_, n) => `<label id="v${n}"><input type="radio" name="v"> Version ${n}</label>`,
  ).join("");
  const html = leafPage(
    "Versions",
    '<h1>Versions</h1><p id="words"><a href="#versions">Words</a></p>' +
      '<fieldset id="versions" data-width="wide" style="display: grid;' +
      ` grid-template-columns: repeat(5, 1fr); border: 0; margin: 0; padding: 0">${radios}</fieldset>`,
  );
  await openPage(page, (await serve(html)).url);
  await resized(page, 1900, 900);
  const rest = page.locator(".lf-anchored-comment-box-rest");
  const versions = page.locator("#versions label");
  const column = (await page.locator("#words").boundingBox())!;
  const fourth = (await versions.nth(3).boundingBox())!;
  expect(fourth.x + fourth.width).toBeGreaterThan(column.x + column.width);
  for (let n = 0; n < 4; n += 1) {
    await versions.nth(n).click();
    await rendered(page);
    await expect(rest).toBeHidden();
  }
  await versions.nth(4).click();
  await expect(rest).toBeVisible();
});

test(
  "an open box left too little room stays in the window with its words and caret",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    await openPage(page, (await serve(A_PARAGRAPH)).url);
    await resized(page, 1440, 800);
    await page
      .locator("#words")
      .click({ modifiers: ["Alt"], position: { x: 40, y: 8 } });
    const field = page.locator(".lf-response-control");
    await expect(field).toBeFocused();
    await page.keyboard.type("Keep these words");
    await page.keyboard.press("ArrowLeft");
    const box = page.locator(".lf-anchored-comment-box");

    await resized(page, 1440, 125);
    await rendered(page);
    expect(
      await box.evaluate((el) => (el as HTMLElement).offsetHeight > innerHeight - 16),
    ).toBe(true);
    expect(
      await page
        .locator(".lf-anchored-comment-box .lf-compose-field")
        .evaluate((frame) => {
          const r = frame.getBoundingClientRect();
          return r.top >= 0 && r.bottom <= innerHeight;
        }),
    ).toBe(true);
    await expect(field).toBeFocused();
    await page.keyboard.type("!");
    await resized(page, 1440, 800);
    await expect(field).toBeFocused();
    await page.keyboard.type("?");
    await expect(field).toHaveJSProperty("value", "Keep these word!?s");
  },
);

for (const box of ["resting", "open"] as const) {
  test(
    `the box beside a tall target waits at the window's top through a scroll (${box})`,
    { tag: "@firefox" },
    async ({ page, serve }) => {
      await openPage(page, (await serve(A_TALL_ASK)).url);
      await resized(page, ...ROOM_IN_THE_MARGIN);
      await page.keyboard.press("q");
      await expect(page.locator(".lf-anchored-comment-box-rest")).toBeVisible();
      if (box === "open") {
        await page.keyboard.press("c");
        await expect(page.locator(".lf-response-control")).toBeFocused();
        await page.keyboard.type("Take the left one");
      }
      await gestureWrites(page, -100);
      await rendered(page);
      const stood = (await page.locator(".lf-anchored-comment-box").boundingBox())!.y;
      const { writes, frames, samples } = await gestureWrites(
        page,
        1500,
        (root, delta, count) =>
          commentingInPage.call("boxAboveRoute", root, delta, count),
      );
      const reads = samples
        .map((s) => s.read)
        .filter((r): r is NonNullable<typeof r> => r !== null);
      const lastRead = samples.at(-1)!.read;
      expect(lastRead).not.toBeNull();
      const held = lastRead!.box;
      expect(held).toBeGreaterThanOrEqual(0);
      expect(held).toBeLessThan(stood);
      const past = reads.filter((r) => r.target < held);
      expect(past.length).toBeGreaterThanOrEqual(frames - 2);
      const carried = past.slice(1).filter((r) => Math.abs(r.box - held) > 0.5);
      expect(carried).toEqual([]);
      const boxWrites = writes.filter((w) =>
        w.target.some((step) => step.includes("lf-anchored-comment-box")),
      );
      expect(scrollFollowers(boxWrites, frames)).toEqual([]);

      const foot = await page.evaluate(
        () => document.getElementById("route")!.getBoundingClientRect().bottom,
      );
      await gestureWrites(page, Math.round(foot) + 200);
      const backRun = await gestureWrites(page, -400, (root, delta, count) =>
        commentingInPage.call("boxBesideRouteFoot", root, delta, count),
      );
      const returned = backRun.samples
        .map((s) => s.read)
        .filter((r): r is NonNullable<typeof r> => r !== null && r.foot > 0.5);
      expect(returned.length).toBeGreaterThanOrEqual(Math.floor(backRun.frames / 3));
      const beside = returned.slice(1).filter((r) => r.shown && r.box < r.foot);
      expect(beside.length).toBe(returned.length - 1);
      if (box === "open") {
        await expect(page.locator(".lf-response-control")).toBeFocused();
        await expect(page.locator(".lf-response-control")).toHaveJSProperty(
          "value",
          "Take the left one",
        );
      }
    },
  );
}

test("a live sample holding the keys raises no box around it", async ({
  page,
  serve,
}) => {
  const html = leafPage(
    "A sample",
    '<h1>A sample</h1><lf-sample id="practice" label="Practice" window>' +
      '<template id="practice-page" data-sample><h1>Practice</h1>' +
      '<lf-group id="route" label="Which route?"><h2 id="route-h">Which route?</h2><lf-options id="routes">' +
      '<lf-option id="left">Take the left route</lf-option>' +
      '<lf-option id="right">Take the right route</lf-option>' +
      "</lf-options></lf-group></template></lf-sample>",
  );
  await openPage(page, (await serve(html)).url);
  await resized(page, ...ROOM_IN_THE_MARGIN);
  const frame = page.frameLocator("#practice iframe");
  await frame.locator("h1").click();
  await page.keyboard.press("q");
  await expect(frame.locator(".lf-anchored-comment-box[data-lf-rest]")).toHaveCount(1);
  await expect(page.locator(".lf-anchored-comment-box[data-lf-rest]")).toHaveCount(0);
});

test("the ring holds on a seat the agent has still to answer", async ({
  page,
  serve,
}) => {
  const html = leafPage(
    "mid-sentence",
    `
<h1 id="t">Mid-sentence</h1>
<lf-group id="shape-decision" label="Galvanised steel for the frame?"><h2 id="shape-decision-h">Galvanised steel for the frame?</h2>
<lf-verdict id="shape" asks>Drop-in, and it needs no sealing.</lf-verdict></lf-group>
<lf-group id="picked-decision" label="Should we keep it?"><h2 id="picked-decision-h">Should we keep it?</h2>
<lf-options id="picked">
  <lf-option id="pk-keep" label="Keep it"><strong>Keep it</strong> Settled by a pick.</lf-option>
  <lf-option id="pk-drop" label="Drop it"><strong>Drop it</strong> The alternative.</lf-option>
</lf-options></lf-group>
<p id="p2">A passage carrying
<lf-suggestion id="sug-window">
  <lf-old>Refill every feeder each morning.</lf-old>
  <lf-new>Refill when the camera shows it half-empty.</lf-new>
</lf-suggestion></p>
`,
  );
  const served = await serve(html, { files: VERDICT_FILES });
  await served.postEvent({
    kind: "action",
    author: "user",
    revision: 1,
    widget: "picked",
    verb: "choose",
    detail: { value: ["pk-keep"] },
    answered: true,
  });
  const root = appendComment(served, "Steel, unless the sealing is quick?", {
    anchor: { element: "shape" },
  });

  await openPage(page, served.url);
  await expectQuestionsAnswered(page, "1/3");
  await (await panelControl(page, "work-list")).click();
  await panelSettled(page, true, "work-list");

  const card = (source: string) =>
    page.locator(`.lf-fp-work-item[data-lf-key='widget:${source}']`);
  await expect(card("shape")).toHaveCount(0);
  await expect(card("sug-window")).toHaveCount(1);
  await showDone(page);
  await expect(card("picked")).toHaveAttribute("data-lf-list", "done");
  await page.locator(".lf-fp-filters button").nth(2).click();
  await expect(
    page
      .locator('.lf-fp-work-item[data-lf-list="agent"]')
      .filter({ hasText: "Steel, unless the sealing is quick?" }),
  ).toHaveCount(1);
  await page.locator(".lf-fp-close").click();
  await panelSettled(page, false);

  await page.locator("#shape .lf-settle").focus();
  await expect(page.locator("#shape-decision")).toHaveAttribute(
    "data-lf-question",
    "1",
  );
  await expectQuestionsAnswered(page, "1/3");

  appendAgentReply(served, root, "Sealing is an afternoon.");
  await told(page);
  await expectQuestionsAnswered(page, "1/3");
  await expect(page.locator("#shape .lf-settle")).toBeFocused();
  await expect(page.locator("#shape-decision")).toHaveAttribute(
    "data-lf-question",
    "1",
  );

  await page.keyboard.press("c");
  await page.waitForFunction((targetRoot: string) => {
    let at: Element | null = document.activeElement;
    while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
    return (
      Boolean(at?.matches(".lf-thread-reply leaf-text")) &&
      at!.closest<HTMLElement>(".lf-page-thread")?.dataset["lfThread"] === targetRoot
    );
  }, root);
  await expect(page.locator(".lf-response-control")).toBeHidden();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  await page.locator("#picked .lf-pick").first().focus();
  await rendered(page);
  await expect(page.locator("[data-lf-question]")).toHaveCount(0);
});

test("c in a thread reaches that thread's own box", async ({ page, serve }) => {
  const served = await serve(PANEL_PAGE);
  const live = appendComment(served, "Six weeks reads long.", {
    anchor: { element: "lede" },
  });
  const gone = appendComment(served, "Settled already.", {
    anchor: { element: "how-cap" },
  });
  served.appendEvent({ kind: "resolve", author: "user", thread: gone });
  await openPage(page, served.url);

  const view = await openPanelThread(page, live);
  await view.focus();
  await expect(view).toBeFocused();
  await page.evaluate(() => scrollTo(0, document.scrollingElement!.scrollHeight));
  await scrollSettled(page);
  const beforeScroll = await page.evaluate(() => scrollY);
  expect(beforeScroll).toBeGreaterThan(0);
  await page.keyboard.press("c");
  await expect(panelField(page)).toBeFocused();
  await expect(panelField(page)).toHaveAttribute("name", "reply");
  await scrollSettled(page);
  expect(await page.evaluate(() => scrollY)).toBe(beforeScroll);

  await page.keyboard.press("Escape");
  await expect(view).toBeFocused();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  const goneView = await openPanelThread(page, gone);
  await goneView.focus();
  await page.keyboard.press("c");
  await expect(panelField(page)).toBeFocused();
  await expect(panelField(page)).toHaveAttribute("name", "reply");
  await expect(panelField(page)).toHaveAttribute(
    "aria-label",
    "Reply to Settled already.",
  );
});

test("c immediately after a walk replies in the card", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE, {
    events: [
      {
        kind: "comment",
        author: "user",
        revision: 1,
        text: "About p41.",
        anchor: { element: "p41", quote: "Paragraph 41." },
      },
    ],
  });
  await openPage(page, served.url);
  const card = page.locator(".lf-margin-preview .lf-page-thread");
  await page.keyboard.press("t");
  await page.keyboard.press("c");
  await expect(card.locator("leaf-text")).toBeFocused();
  await scrollSettled(page);
  await expect(card.locator("leaf-text")).toBeInViewport();
});

test("keys pressed as g g sets off act where g g lands", async ({ page, serve }) => {
  const html = LONG_PAGE.replace(
    "<p id='p1'>Paragraph 1.",
    "<p id='p1'>Paragraph 1. <a href='#p1'>The top link</a>",
  ).replace(
    "<p id='p41'>Paragraph 41.",
    "<p id='p41'>Paragraph 41. <a href='#p41'>A link</a>",
  );
  await openPage(page, (await serve(html)).url);
  const link = page.locator("#p41 a");
  for (const [key, lands] of [
    ["c", page.locator('.lf-fp-field leaf-text[name="comment"]')],
    ["Tab", page.locator("#p1 a")],
  ] as const) {
    await link.focus();
    await scrollSettled(page);
    await page.keyboard.press("g");
    await page.keyboard.press("g");
    await page.keyboard.press(key);
    await expect(lands).toBeFocused();
    await scrollSettled(page);
    expect(Math.abs(await page.evaluate(() => scrollY))).toBeLessThanOrEqual(2);
    await page.keyboard.press("Escape");
  }
});

test("c in a seated thread reaches the thread it is in", async ({ page, serve }) => {
  const html = leafPage(
    "seated",
    `
<h1 id="t">Seated</h1>
<lf-group id="shape-decision" label="Which material?"><h2 id="shape-decision-h">Which material?</h2>
<lf-options id="shape">
  <lf-option id="sh-steel" label="Steel"><strong>Steel</strong> Galvanised, drop-in.</lf-option>
  <lf-option id="sh-cedar" label="Cedar"><strong>Cedar</strong> Cheap; needs sealing.</lf-option>
</lf-options></lf-group>
<lf-test-plan id="hub" label="The rail">
  <lf-test-task id="fitting" status="active" talk><strong>Who fits the rail?</strong>
  Either crew can take it, and neither has said which week.</lf-test-task>
</lf-test-plan>
`,
  );
  const served = await serve(html);
  const said: string[] = [];
  for (const text of ["First remark.", "Second remark."]) {
    const id = appendComment(served, text, { anchor: { element: "fitting" } });
    said.push(id);
    appendAgentReply(served, id, "Noted.");
  }
  await openPage(page, served.url);
  await expect(page.locator(".lf-page-thread")).toHaveCount(2);

  await page.locator("#shape .lf-pick").first().focus();
  await page.keyboard.press("c");
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  const second = page.locator(`.lf-page-thread[data-lf-thread="${said[1]}"]`);
  await second.focus();
  await page.keyboard.press("c");
  await expect(
    second.locator(
      "> .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply leaf-text",
    ),
  ).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(second).toBeFocused();
  await page.keyboard.press("Escape");
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(
    true,
  );
});

test("commenting on a closed disclosure leaves it closed", async ({ page, serve }) => {
  await openPage(page, (await serve(DISCLOSED_PAGE)).url);
  const disclosure = page.locator("#dsc");
  const summary = page.locator("#dsc-head");
  await expect(disclosure).not.toHaveAttribute("open", "");

  for (const [name, gesture] of [
    [
      "keyboard",
      async () => {
        await summary.focus();
        await page.keyboard.press("c");
      },
    ],
    ["pointer", () => summary.click({ modifiers: ["Alt"] })],
  ] as const) {
    await test.step(name, async () => {
      await gesture();
      await expect(page.locator(".lf-response-control")).toBeFocused();
      await expect(disclosure).not.toHaveAttribute("open", "");
      await page.keyboard.press("Escape");
      await expect(page.locator(".lf-anchored-comment-box-draft")).toBeHidden();
    });
  }
});

test("opening comment preserves the visible reading position", async ({
  page,
  serve,
}) => {
  const target = (id: string, height: number) =>
    `<section id="${id}" tabindex="0" style="height:${height}px">` +
    "<h2>A section to comment on</h2><p>Keep these words where they are.</p>" +
    '</section><div style="height:1400px"></div>';
  const gap = '<div style="height:1000px"></div>';
  const html = leafPage(
    "Comment without travel",
    `${gap}${target("past-foot", 1400)}${target("clipped", 120)}` +
      `<div id="reading" style="height:820px;overflow:auto">${gap}` +
      `${target("past-head", 1400)}${target("clipped-nested", 120)}</div>${gap}`,
  );
  await openPage(page, (await serve(html)).url);
  await resized(page, 800, 900);

  const readScroll = (id: string) =>
    page.evaluate(
      (targetId: string) => ({
        page: document.scrollingElement!.scrollTop,
        pane: document.querySelector<HTMLElement>("#reading")!.scrollTop,
        target: document.getElementById(targetId)!.getBoundingClientRect().top,
      }),
      id,
    );

  for (const [id, top] of [
    ["past-foot", 320],
    ["past-head", -500],
    ["clipped", 780],
    ["clipped-nested", 780],
  ] as const) {
    await test.step(id, async () => {
      await page.evaluate(
        ([targetId, y]: readonly [string, number]) => {
          const el = document.getElementById(targetId)!;
          el.focus({ preventScroll: true });
          const reading = document.querySelector<HTMLElement>("#reading")!;
          const nested = reading.contains(el);
          if (nested) {
            document.scrollingElement!.scrollTop += reading.getBoundingClientRect().top;
          }
          const box = nested ? reading : document.scrollingElement!;
          box.scrollTop += el.getBoundingClientRect().top - y;
        },
        [id, top] as const,
      );
      await scrollSettled(page);
      const before = await readScroll(id);
      await page.keyboard.press("c");
      await expect(page.locator(".lf-response-control")).toBeFocused();
      await rendered(page);
      await scrollSettled(page);
      expect(await readScroll(id)).toEqual(before);
      await page.keyboard.press("Escape");
      await expect(page.locator(".lf-anchored-comment-box-draft")).toBeHidden();
    });
  }
});

test("select mode comments on a clipped card without moving the board", async ({
  browser,
  serve,
}) => {
  const board = "#crowd";
  const served = await serve(SQUEEZED_BOARD_PAGE);
  const context = await browser.newContext({
    viewport: { width: 720, height: 844 },
    hasTouch: true,
  });
  const page = await openPage(await context.newPage(), served.url);

  const choose = async (selector: string) => {
    await page.keyboard.press("s");
    await expect(page.locator(".lf-select-mode-hint")).not.toHaveCount(0);
    const code = await page.evaluate((sel: string) => {
      const target = document.querySelector(sel)!.getBoundingClientRect();
      return [...document.querySelectorAll<HTMLElement>(".lf-select-mode-hint")].sort(
        (a, b) => {
          const ar = a.getBoundingClientRect();
          const br = b.getBoundingClientRect();
          return (
            Math.hypot(ar.left - target.left, ar.top - target.top) -
            Math.hypot(br.left - target.left, br.top - target.top)
          );
        },
      )[0]!.dataset["lfHintCode"]!;
    }, selector);
    await page.keyboard.type(code);
    await expect(page.locator(".lf-response-control")).toBeFocused();
  };

  const boardReading = (selector: string) =>
    page.evaluate(
      ([boardSel, cardSel]: readonly [string, string]) => {
        const b = document.querySelector<HTMLElement>(boardSel)!;
        const view = b.getBoundingClientRect();
        const card = document.querySelector(cardSel)!.getBoundingClientRect();
        return {
          scrollLeft: b.scrollLeft,
          visible: Math.max(
            0,
            Math.min(card.right, view.right, innerWidth) -
              Math.max(card.left, view.left, 0),
          ),
          width: card.width,
        };
      },
      [board, selector] as const,
    );

  const wholeBefore = await boardReading("#sq-card-0");
  expect(Math.abs(wholeBefore.visible - wholeBefore.width)).toBeLessThanOrEqual(1);
  await choose("#sq-card-0");
  expect((await boardReading("#sq-card-0")).scrollLeft).toBe(wholeBefore.scrollLeft);
  await page.keyboard.press("Escape");
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeHidden();

  await page.evaluate((boardSel: string) => {
    const b = document.querySelector<HTMLElement>(boardSel)!;
    const card = document.querySelector("#sq-card-3")!;
    b.scrollLeft +=
      card.getBoundingClientRect().left - b.getBoundingClientRect().right + 24;
  }, board);
  await scrollSettled(page);
  const sliverBefore = await boardReading("#sq-card-3");
  expect(sliverBefore.visible).toBeGreaterThan(0);
  expect(sliverBefore.visible).toBeLessThan(sliverBefore.width / 4);
  await choose("#sq-card-3");
  expect(await boardReading("#sq-card-3")).toEqual(sliverBefore);
  await expect(page.locator(".lf-response-control")).toHaveAttribute(
    "aria-label",
    /Perch 3/,
  );
});

test("c enters a seated reply without revealing the thread heading", async ({
  page,
  serve,
}) => {
  const html = leafPage(
    "Reply without travel",
    '<div style="height:1000px"></div>' +
      '<lf-test-plan id="hub" label="A task">' +
      '<lf-test-task id="fitting" status="active" talk>A task to discuss.</lf-test-task>' +
      '</lf-test-plan><div style="height:1400px"></div>',
  );
  const served = await serve(html);
  appendComment(
    served,
    "A thread beside the task, whose head stands well above its reply. ".repeat(12),
    { anchor: { element: "fitting" } },
  );
  await openPage(page, served.url);
  await resized(page, 800, 900);
  const thread = page.locator(".lf-page-thread");
  const reply = thread.locator("leaf-text");
  await expect(reply).toBeVisible();

  for (const replyVisible of [true, false] as const) {
    await test.step(
      replyVisible ? "reply visible" : "reply below viewport",
      async () => {
        await thread.evaluate((el, visible: boolean) => {
          (el as HTMLElement).focus({ preventScroll: true });
          const rect = el.querySelector("leaf-text")!.getBoundingClientRect();
          scrollBy(0, rect.top - (visible ? 110 : 905));
        }, replyVisible);
        await scrollSettled(page);
        const before = await page.evaluate(() => scrollY);
        if (replyVisible) {
          expect((await thread.boundingBox())!.y).toBeLessThan(42);
          expect((await reply.boundingBox())!.y).toBeGreaterThanOrEqual(100);
        } else {
          expect((await reply.boundingBox())!.y).toBeGreaterThanOrEqual(900);
          expect((await thread.boundingBox())!.y).toBeLessThan(900);
        }
        await page.keyboard.press("c");
        await expect(reply).toBeFocused();
        await scrollSettled(page);
        if (replyVisible) {
          expect(await page.evaluate(() => scrollY)).toBe(before);
        } else {
          const box = (await reply.boundingBox())!;
          expect(box.y).toBeGreaterThanOrEqual(42);
          expect(box.y + box.height).toBeLessThanOrEqual(900);
        }
        await page.keyboard.press("Escape");
      },
    );
  }
});

test("c opens page comment, g T opens Threads, and reading surfaces stand down comment boxes", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(TARGETS_PAGE)).url);
  const comment = page.locator('.lf-fp-field leaf-text[name="comment"]');
  const threads = page.locator(panelView("threads"));
  const box = page.locator(".lf-anchored-comment-box");

  await test.step("c opens page comment directly and g T navigates to empty Threads", async () => {
    await page.keyboard.press("c");
    await expect(comment).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(comment).not.toBeFocused();
    await panelSettled(page, false);

    await page.keyboard.press("g");
    await page.keyboard.press("Shift+t");
    await expect(threads).toBeFocused();
    await page.keyboard.press("c");
    await expect(comment).toBeFocused();
    await page.keyboard.press("Escape");
    await panelSettled(page, false);
  });

  await test.step("each reading surface stands a comment box down with no mode", async () => {
    for (let round = 0; round < 2; round += 1) {
      const prose = (await page.locator("#prose").boundingBox())!;
      await select(
        page,
        [prose.x + 2, prose.y + 4],
        [prose.x + prose.width / 2, prose.y + 4],
        8,
      );
      await expect(box).toBeVisible();
      await page.keyboard.press("g");
      await page.keyboard.press("Shift+t");
      await expect(threads).toBeVisible();
      await expect(box).toBeHidden();
      await page.keyboard.press("Escape");
      await expect(threads).toHaveCount(0);
    }
  });
});

test("g C focuses the comment field from every context", async ({ page, serve }) => {
  const html = leafPage(
    "Direct page comment",
    '<h1 id="t">Direct page comment</h1>' +
      '<p id="prose">A paragraph with words to select before commenting on the page.</p>' +
      '<lf-group id="pick-group" label="Direction"><h2 id="pick-h">Direction</h2>' +
      '<lf-options id="pick">' +
      '<lf-option id="a" label="Keep">Keep</lf-option>' +
      '<lf-option id="b" label="Rewrite">Rewrite</lf-option>' +
      "</lf-options></lf-group>",
  );
  const served = await serve(html);
  await served.publish(2, html, "two");
  appendComment(served, "A thread on the page.");
  await openPage(page, served.url);

  const panel = page.locator(".lf-floating-panel");
  const comment = page.locator('.lf-fp-field leaf-text[name="comment"]');

  const goPageComment = async () => {
    await page.keyboard.press("g");
    await page.keyboard.press("Shift+c");
    await expect(comment).toBeFocused();
  };

  await page.keyboard.press("q");
  await expect(page.locator("#pick-group")).toHaveAttribute("data-lf-question", "1");
  await expect(
    page.locator(".lf-anchored-comment-box-rest"),
  ).toHaveAccessibleDescription("Comment on group · Direction");
  await goPageComment();
  await expect(page.locator(".lf-anchored-comment-box-draft")).toHaveCount(0);
  await page.keyboard.type("go");
  await expect(comment).toHaveJSProperty("value", "go");
  await page.keyboard.press("Escape");
  await expect(comment).not.toBeFocused();
  await expect(comment).toHaveJSProperty("value", "go");

  const prose = (await page.locator("#prose").boundingBox())!;
  await select(
    page,
    [prose.x + 2, prose.y + 4],
    [prose.x + prose.width / 2, prose.y + 4],
    8,
  );
  await expect(page.locator(".lf-anchored-comment-box")).toBeVisible();
  await goPageComment();
  await page.keyboard.press("Escape");
  await expect(comment).not.toBeFocused();

  await page.keyboard.press("g");
  await page.keyboard.press("Shift+v");
  await expect(panel).toHaveAttribute("data-lf-open", "versions");
  await goPageComment();
  await panelSettled(page, false);
  await page.keyboard.press("Escape");
  await expect(comment).not.toBeFocused();

  await page.keyboard.press("t");
  await expect(panel).toHaveAttribute("data-lf-open", "thread");
  await goPageComment();
  await panelSettled(page, false);
  await page.keyboard.press("Escape");
  await expect(comment).not.toBeFocused();

  await page.keyboard.press(".");
  await expect(panel).toHaveAttribute("data-lf-rest", "mark");
  await goPageComment();
  await expect(panel).not.toHaveAttribute("data-lf-rest", "mark");
  await page.keyboard.press("Escape");
  await expect(comment).not.toBeFocused();

  await page.keyboard.press("w");
  await expect(page.locator("html")).toHaveAttribute("data-lf-draw-mode", "");
  await page.mouse.move(prose.x + 10, prose.y + 6);
  await page.mouse.down();
  await page.mouse.move(prose.x + prose.width * 0.4, prose.y + 12, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator(".lf-anchored-comment-box-draft")).toHaveCount(1);
  await expect(page.locator(".lf-response-control")).toBeFocused();
  await page.keyboard.type("ink note");
  await page.keyboard.press("Shift+Tab");
  await expect(page.locator(".lf-anchored-comment-box-draft")).toHaveCount(1);
  await expect(page.locator("html")).toHaveAttribute("data-lf-draw-mode", "");
  await goPageComment();
  await expect(page.locator("html")).not.toHaveAttribute("data-lf-draw-mode", "");
  await expect(page.locator(".lf-anchored-comment-box-draft")).toHaveCount(0);
  const drafts = await storedDrafts(page);
  expect(
    Object.values(drafts).some((draft) => {
      const d = draft as { text?: string; payload?: { drawing?: unknown } } | undefined;
      return Boolean(d?.payload?.drawing) && d?.text === "ink note";
    }),
  ).toBe(true);
  await page.keyboard.type(" draw");
  await expect(comment).toHaveJSProperty("value", "go draw");
  await page.keyboard.press("Escape");
  await expect(comment).not.toBeFocused();

  await page.keyboard.press("l");
  await expect(page.locator(".lf-fp-mode")).toHaveText("Design");
  await goPageComment();
  await expect(page.locator(".lf-fp-mode")).toBeHidden();
  await sending(page, "page comment after g C", async () => {
    await page.keyboard.type(" design");
    await expect(comment).toHaveJSProperty("value", "go draw design");
    await page.keyboard.press("Enter");
  });

  const sent = (await served.readEvents()).filter(
    (event) => event.kind === "comment" && event["text"] === "go draw design",
  );
  expect(sent).toHaveLength(1);
  expect("anchor" in sent[0]!).toBe(false);
});

test("page modes and reading surfaces transition cleanly", async ({ page, serve }) => {
  const html = leafPage(
    "Page modes",
    '<h1 id="t">Page modes</h1>' +
      '<p id="prose">A paragraph for drawing and reading-surface transitions.</p>',
  );
  const served = await serve(html);
  appendComment(served, "Unread agent note.", { author: "agent" });
  await openPage(page, served.url);
  const comment = page.locator('.lf-fp-field leaf-text[name="comment"]');

  await page.keyboard.press("c");
  await expect(comment).toBeFocused();
  await page.keyboard.type("kept page draft");
  await page.keyboard.press("Escape");
  await expect(comment).not.toBeFocused();
  await page.keyboard.press("w");
  await expect(page.locator("html")).toHaveAttribute("data-lf-draw-mode", "");
  await page.keyboard.press("g");
  await page.keyboard.press("i");
  await expect(page.locator("html")).not.toHaveAttribute("data-lf-draw-mode", "");
  await expect(comment).toBeFocused();
  await expect(comment).toHaveJSProperty("value", "kept page draft");
  await page.keyboard.press("Escape");
  await expect(comment).not.toBeFocused();

  const prose = (await page.locator("#prose").boundingBox())!;
  await page.keyboard.press("w");
  await page.mouse.move(prose.x + 10, prose.y + 6);
  await page.mouse.down();
  await page.mouse.move(prose.x + prose.width * 0.4, prose.y + 12, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator(".lf-anchored-comment-box-draft")).toHaveCount(1);
  await expect(page.locator(".lf-response-control")).toBeFocused();
  await page.keyboard.type("kept ink note");
  await page.keyboard.press("Shift+Tab");
  await expect(page.locator(".lf-anchored-comment-box-draft")).toHaveCount(1);
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+t");
  await expect(page.locator(panelView("threads"))).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute("data-lf-draw-mode", "");
  await expect(page.locator(".lf-anchored-comment-box-draft")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator(panelView("threads"))).toHaveCount(0);
  const drafts = await storedDrafts(page);
  expect(
    Object.values(drafts).some((draft) => {
      const d = draft as { text?: string; payload?: { drawing?: unknown } } | undefined;
      return Boolean(d?.payload?.drawing) && d?.text === "kept ink note";
    }),
  ).toBe(true);

  await page.keyboard.press("w");
  await expect(page.locator("html")).toHaveAttribute("data-lf-draw-mode", "");
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+h");
  await expect(page.locator("html")).toHaveAttribute("data-lf-draw-mode", "");
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+h");
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+p");
  await expect(page.locator(".lf-page-map-dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".lf-page-map-dialog")).toBeHidden();
  await expect(page.locator("html")).toHaveAttribute("data-lf-draw-mode", "");
  await page.keyboard.press("g");
  await page.keyboard.press("u");
  await expect(page.locator("html")).not.toHaveAttribute("data-lf-draw-mode", "");
  await expect(page.locator(panelView("thread"))).toBeVisible();
});

test("reloading with a design draft keeps design mode", async ({ page, serve }) => {
  const html = leafPage(
    "Design reload",
    '<h1 id="t">Design reload</h1>' +
      '<p id="prose">A paragraph for reloading in Design mode.</p>',
  );
  await openPage(page, (await serve(html)).url);
  await page.keyboard.press("l");
  await expect(page.locator(".lf-fp-mode")).toHaveText("Design");
  await page.locator("#prose").click();
  const field = page.locator(".lf-response-control");
  await expect(field).toBeFocused();
  await writeField(field, "design reload draft");
  await page.reload();
  await waitUntilReady(page);
  await expect(page.locator(".lf-fp-mode")).toHaveText("Design");
  await expect(page.locator(".lf-legend-box")).not.toHaveCount(0);
});

test("page search from a margin thread card keeps the card open", async ({
  browser,
  serve,
}) => {
  const html = leafPage(
    "Margin card search",
    '<h1 id="t">Margin card search</h1>' +
      '<p id="prose">A paragraph with an anchored thread in the rail.</p>',
  );
  const served = await serve(html, {
    events: [
      {
        kind: "comment",
        id: "m1",
        author: "user",
        revision: 1,
        anchor: { element: "prose" },
        text: "Margin thread",
      },
    ],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await openPage(await context.newPage(), served.url);
  await page.locator(".lf-margin-entry").first().click();
  const card = page.locator(".lf-margin-preview");
  await expect(card).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(card).toBeVisible();
  await page.keyboard.press("/");
  await expect(page.getByRole("searchbox", { name: "Search page text" })).toBeFocused();
  await expect(card).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(card).toBeVisible();
});

for (const shown of ["results", "chart"] as const) {
  test(`a page comment records the sections on screen (${shown})`, async ({
    browser,
    serve,
  }) => {
    const slides = Object.entries(DECK_SLIDES)
      .map(
        ([id, content]) =>
          `<section id="${id}"${id === shown ? "" : " hidden"}>${content}</section>`,
      )
      .join("");
    const html = leafPage(
      "Quarterly review",
      '<header id="deck-title"><h1>Quarterly review, third quarter</h1></header>' +
        `<div id="slides">${slides}</div>`,
      { layout: "workspace" },
    );
    const served = await serve(html);
    const context = await browser.newContext({
      viewport: { width: 1200, height: 900 },
    });
    const page = await openPage(await context.newPage(), served.url);
    await sending(page, "the page comment", async () => {
      await writeField(await pageComment(page), "Drop this one");
      await page.keyboard.press("Enter");
    });

    const comments = (await served.readEvents()).filter((e) => e.kind === "comment");
    expect(comments).toHaveLength(1);
    expect("anchor" in comments[0]!).toBe(false);
    expect(comments[0]!["viewing"]).toEqual(["deck-title", shown]);
  });
}

test(
  "other responses open on a phone without moving the page",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const html = leafPage(
      "Opening hours",
      "<h1>Opening hours</h1><p>Two rooms, one kitchen.</p>" +
        '<lf-group id="hours"><h2>When do we open?</h2>' +
        '<div style="height: 1600px">Every day but Monday.</div></lf-group>',
    );
    const served = await serve(html);
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
    });
    const page = await openPage(await context.newPage(), served.url);
    await page.getByRole("button", { name: "Comment", exact: true }).first().tap();
    await page.getByRole("button", { name: "Other responses", exact: true }).tap();
    await expect(page.locator(".lf-response-options")).toBeFocused();
    await rendered(page);
    expect(await page.evaluate(() => scrollY)).toBe(0);
  },
);

test(
  "reply in questions takes words at once on a phone",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const served = await serve(TARGETS_PAGE);
    appendComment(served, "Which build should ship?", {
      author: "agent",
      question: true,
    });
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
    });
    const page = await openPage(await context.newPage(), served.url);
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(
      true,
    );
    await openQuestions(page);
    await page.locator(".lf-fp-work-head .lf-fp-reply").tap();
    const reply = page.locator(".lf-fp-reply-outlet leaf-text");
    await expect(reply).toBeFocused();
    await page.keyboard.type("The second.");
    await expect(reply).toHaveJSProperty("value", "The second.");
  },
);
