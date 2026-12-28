/**
 * Compare Leaf's marks by the questions a reader asks on one sample.
 * `placement marks` puts a few marks on many kinds of box.
 *
 *   uv run leaf-dev marks [--base[=REF]]
 *
 * Each row in `GROUPS` puts related states side by side. Keep different routes even
 * when their captures look identical: a change may break just one of them. Frame the
 * same part of the box across a comparison, including the mark the row asks about.
 *
 * Each tile stands on a copy of the sample of its own, seeded with the comments it
 * needs (`SEEDS`), served from this working tree (and with `--base`, from the merge
 * base or REF too) in a fresh tab at 2× in the light scheme. Each capture is cut to
 * `TILE`, held `PAD` outside the box at the edge the tile names, so a mark standing
 * outside its box shows whole. Writes `.tmp/marks-gallery/report/index.html`.
 */
import fs from "node:fs";
import path from "node:path";
import type * as Playwright from "playwright-core";
import {
  goToThreads,
  settle,
  takeScreenshot,
  waitUntilReady,
  WINDOWS,
} from "../lib/browser.ts";
import {
  type GalleryItem,
  type GallerySection,
  type GalleryVisit,
  makeGalleryCommand,
  SCALE,
} from "../lib/gallery.ts";
import { REPO_ROOT } from "../lib/repo.ts";
import {
  asAgent,
  assertPresent,
  keyboardModality,
  openVersions,
  watched,
} from "../lib/states/helpers.ts";
import type { DriveContext, StateDriver } from "../lib/visits.ts";

const SOURCE = path.join(REPO_ROOT, "examples", "heat-loss.html");
const WINDOW = WINDOWS.macbook;
// Every tile's size in CSS pixels, and how far outside its box it starts: room for the
// widest mark outside a box, a region's gap and its ring, with words around it.
const TILE = [360, 110] as const;
const PAD = 32;
// Where the pointer rests after an input: the window's left edge, over no box.
const REST = [5, 450] as const;

const PARAGRAPH = "#heat-fabric-note";
const PARAGRAPH_MARKER = '[data-lf-margin-for="heat-fabric-note"] .lf-margin-marker';
const QUESTION = "#heat-first-decision";
const OPTIONS = "#heat-first";
const OPTION = "#heat-opt-hatch";
const OPTION_MARKER = '[data-lf-margin-for="heat-opt-hatch"] .lf-margin-marker';
const CARD = ".lf-margin-preview-card:visible";
const COMMENT_BOX = ".lf-anchored-comment-box";
const POINTED_ROW = ".lf-fp-thread.lf-mark-hover";
// The words the revised copy rewords, and those a draft on words selects.
const REWORDED = "The survey’s estimates";
const DRAFTED = "survey’s estimates";

type SeedEvent = Readonly<Record<string, unknown>>;

const comment = (
  id: string,
  text: string,
  anchor: Readonly<Record<string, string>>,
): SeedEvent => ({
  kind: "comment",
  author: "agent",
  agent: "Claude",
  session: "marks",
  revision: 1,
  id,
  text,
  anchor,
});

const ON_OPTIONS = comment(
  "on-options",
  "The hatch quote assumes the installer's March slot holds.",
  { element: "heat-first" },
);
const ON_PARAGRAPH = comment(
  "on-paragraph",
  "This paragraph counts the bay window's frame with its glass.",
  { element: "heat-fabric-note" },
);
const ON_WORDS = comment(
  "on-words",
  "A 20°C difference is a cold-week figure, not a seasonal average.",
  { quote: "20°C warmer inside than out" },
);
const ON_OPTION = comment("on-option", "The hatch quote is from March.", {
  element: "heat-opt-hatch",
});
const CHOSE: SeedEvent = {
  kind: "action",
  id: "chose-hatch",
  author: "user",
  revision: 1,
  widget: "heat-first",
  verb: "choose",
  detail: { value: ["heat-opt-hatch"] },
  answered: true,
};

type SeedName = keyof typeof SEEDS;

const SEEDS = {
  comments: [ON_OPTIONS, ON_PARAGRAPH],
  words: [ON_OPTIONS, ON_WORDS],
  chosen: [ON_OPTIONS, ON_OPTION, CHOSE],
  none: [],
} as const satisfies Record<string, ReadonlyArray<SeedEvent>>;

// --- Plain-promise page interaction drivers ---

async function scrolled(
  page: Playwright.Page,
  selector: string,
  block: ScrollLogicalPosition = "center",
  room = 0,
): Promise<void> {
  await page
    .locator(selector)
    .first()
    .evaluate(
      (el, [blk, offset]) => {
        el.scrollIntoView({ block: blk, behavior: "instant" });
        scrollBy(0, -offset);
      },
      [block, room] as const,
    );
  await settle(page);
}

async function away(page: Playwright.Page): Promise<void> {
  await page.mouse.move(REST[0], REST[1]);
  await settle(page);
}

async function point(page: Playwright.Page, selector: string): Promise<void> {
  const box = assertPresent(
    await page.locator(selector).boundingBox(),
    `${selector} draws no box`,
  );
  await page.mouse.move(box.x + 200, box.y + box.height / 2);
}

async function within(page: Playwright.Page, selector: string): Promise<void> {
  await page.waitForFunction(
    (s: string) => Boolean(document.querySelector(s)?.matches(":focus-within")),
    selector,
  );
}

async function marked(
  page: Playwright.Page,
  selector: string,
  attribute: string,
): Promise<void> {
  await page.locator(`${selector}[${attribute}]`).waitFor();
}

async function cardOpen(page: Playwright.Page): Promise<void> {
  await page.locator(CARD).waitFor();
}

async function altClick(page: Playwright.Page, selector: string): Promise<void> {
  await point(page, selector);
  await page.keyboard.down("Alt");
  await marked(page, selector, "data-lf-aimed");
  await page.mouse.down();
  await page.mouse.up();
  await page.keyboard.up("Alt");
  await within(page, COMMENT_BOX);
}

async function drag(
  page: Playwright.Page,
  start: readonly [number, number],
  end: readonly [number, number],
): Promise<void> {
  await page.mouse.move(start[0], start[1]);
  await page.mouse.down();
  await page.mouse.move(end[0], end[1], { steps: 10 });
  await page.mouse.up();
  await page.waitForFunction(() => (getSelection()?.toString().length ?? 0) > 0);
}

async function atRest(page: Playwright.Page): Promise<void> {
  await scrolled(page, PARAGRAPH);
}

async function question(page: Playwright.Page, ctx: DriveContext): Promise<void> {
  await scrolled(page, QUESTION);
  await page.keyboard.press("q");
  await ctx.expect(page.locator(QUESTION)).toBeFocused();
  await scrolled(page, QUESTION, "start", 60);
}

async function optionByTab(page: Playwright.Page): Promise<void> {
  await scrolled(page, OPTIONS);
  await page.keyboard.press("Tab");
  await within(page, OPTION);
  await scrolled(page, OPTIONS, "start", 120);
}

async function threadCard(page: Playwright.Page, ctx: DriveContext): Promise<void> {
  await scrolled(page, QUESTION);
  await page.keyboard.press("q");
  await ctx.expect(page.locator(QUESTION)).toBeFocused();
  await page.keyboard.press("t");
  await cardOpen(page);
  await within(page, ".lf-margin-preview");
  await away(page);
  await scrolled(page, OPTIONS, "start", 120);
}

async function replyField(page: Playwright.Page, ctx: DriveContext): Promise<void> {
  await threadCard(page, ctx);
  await page.keyboard.press("c");
  await within(page, ".lf-margin-preview .lf-compose-field");
}

async function rowPointed(
  page: Playwright.Page,
  words = "This paragraph counts",
): Promise<void> {
  await scrolled(page, PARAGRAPH);
  await goToThreads(page);
  await page.locator(".lf-fp-thread", { hasText: words }).first().hover();
  await page.locator(POINTED_ROW).waitFor();
}

async function markerByTab(page: Playwright.Page, ctx: DriveContext): Promise<void> {
  await scrolled(page, PARAGRAPH);
  await keyboardModality(page);
  const marker = page.locator(PARAGRAPH_MARKER).first();
  await marker.focus();
  await ctx.expect(marker).toBeFocused();
}

async function selectHint(page: Playwright.Page): Promise<void> {
  await scrolled(page, PARAGRAPH);
  await page.keyboard.press("s");
  await page.locator(".lf-select-mode-hint").first().waitFor();
  const code = await page.evaluate((selector: string) => {
    const target = document.querySelector(selector);
    if (!target) return null;
    const at = target.getBoundingClientRect();
    const distance = (hint: Element) => {
      const box = hint.getBoundingClientRect();
      return Math.hypot(box.x - at.x, box.y - at.y);
    };
    const nearest = [
      ...document.querySelectorAll<HTMLElement>(".lf-select-mode-hint"),
    ].sort((one, other) => distance(one) - distance(other))[0];
    return nearest?.dataset["lfHintCode"] ?? null;
  }, PARAGRAPH);

  for (let i = 0; i < 16; i += 1) {
    const current = await page.evaluate(
      () =>
        document.querySelector<HTMLElement>(".lf-select-mode-hint.lf-current")?.dataset[
          "lfHintCode"
        ] ?? null,
    );
    if (current === code) {
      await scrolled(page, PARAGRAPH);
      return;
    }
    await page.keyboard.press("Tab");
    await page.waitForFunction(
      (was: string | null) =>
        (document.querySelector<HTMLElement>(".lf-select-mode-hint.lf-current")
          ?.dataset["lfHintCode"] ?? null) !== was,
      current,
    );
  }
  throw new Error(`Tab never reached the paragraph's hint ${code}`);
}

async function paragraphAfterEscape(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await scrolled(page, PARAGRAPH);
  await altClick(page, PARAGRAPH);
  await page.keyboard.press("Escape");
  await ctx.expect(page.locator(PARAGRAPH)).toBeFocused();
  await away(page);
}

async function versionsOpen(page: Playwright.Page): Promise<void> {
  await openVersions(page);
  await away(page);
}

async function searchMatch(page: Playwright.Page, ctx: DriveContext): Promise<void> {
  await page.keyboard.press("/");
  await ctx
    .expect(page.getByRole("searchbox", { name: "Search page text" }))
    .toBeFocused();
  await page.keyboard.type("the");
  await page.waitForFunction(() => {
    const active = CSS.highlights.get("lf-search-active");
    return active !== undefined && active.size > 0;
  });
  for (let i = 0; i < 20; i += 1) {
    const inParagraph = await page.evaluate((selector: string) => {
      const range = [...(CSS.highlights.get("lf-search-active") ?? [])][0];
      return Boolean(range?.startContainer.parentElement?.closest(selector));
    }, PARAGRAPH);
    if (inParagraph) {
      await scrolled(page, PARAGRAPH);
      return;
    }
    const prev = await page.evaluateHandle(() => {
      const range = [...(CSS.highlights.get("lf-search-active") ?? [])][0];
      return range ? ([range.startContainer, range.startOffset] as const) : null;
    });
    try {
      await page.keyboard.press("Tab");
      await page.waitForFunction((was: readonly [Node, number] | null) => {
        const range = [...(CSS.highlights.get("lf-search-active") ?? [])][0];
        if (!range || !was) return false;
        return range.startContainer !== was[0] || range.startOffset !== was[1];
      }, prev);
    } finally {
      await prev.dispose();
    }
  }
  throw new Error("no match of 'the' in the paragraph became current");
}

async function threadOpen(page: Playwright.Page): Promise<void> {
  await scrolled(page, PARAGRAPH);
  await page.locator(PARAGRAPH_MARKER).first().click();
  await cardOpen(page);
  await away(page);
}

async function markerPointed(page: Playwright.Page): Promise<void> {
  await scrolled(page, PARAGRAPH);
  await page.locator(PARAGRAPH_MARKER).first().hover();
}

async function aimed(page: Playwright.Page): Promise<void> {
  await scrolled(page, PARAGRAPH);
  await point(page, PARAGRAPH);
  await page.keyboard.down("Alt");
  await marked(page, PARAGRAPH, "data-lf-aimed");
}

async function selectAim(page: Playwright.Page): Promise<void> {
  await scrolled(page, PARAGRAPH);
  await page.keyboard.press("s");
  await page.locator(".lf-select-mode-hint").first().waitFor();
  await point(page, PARAGRAPH);
  await marked(page, PARAGRAPH, "data-lf-aimed");
}

async function designAim(page: Playwright.Page): Promise<void> {
  await scrolled(page, PARAGRAPH);
  await page.keyboard.press("l");
  await page.locator(".lf-legend-box").first().waitFor();
  await point(page, PARAGRAPH);
  await marked(page, PARAGRAPH, "data-lf-aimed");
}

async function reactionTarget(page: Playwright.Page, ctx: DriveContext): Promise<void> {
  await question(page, ctx);
  await page.keyboard.press("e");
  const responses = '[data-lf-margin-entry-owner="responses"]';
  await page.locator(responses).first().waitFor();
  await page.keyboard.press("Tab");
  await within(page, responses);
}

async function pending(page: Playwright.Page): Promise<void> {
  await scrolled(page, PARAGRAPH);
  await altClick(page, PARAGRAPH);
  await page.keyboard.type("Does this count the frame?");
  await away(page);
}

async function selected(page: Playwright.Page): Promise<void> {
  await scrolled(page, PARAGRAPH);
  const box = assertPresent(
    await page.locator(PARAGRAPH).boundingBox(),
    `${PARAGRAPH} draws no box`,
  );
  await drag(page, [box.x + 2, box.y + 12], [box.x + 420, box.y + box.height - 14]);
}

async function wordsPointed(page: Playwright.Page): Promise<void> {
  await rowPointed(page, "A 20°C difference");
}

async function wordsDraft(page: Playwright.Page): Promise<void> {
  await scrolled(page, PARAGRAPH);
  const ends = await page.locator(PARAGRAPH).evaluate((el, words: string) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const data = node.textContent ?? "";
      const at = data.indexOf(words);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + words.length);
      const rects = range.getClientRects();
      const first = rects[0];
      const last = rects[rects.length - 1];
      if (!first || !last) return null;
      return [
        [first.left + 1, first.top + first.height / 2],
        [last.right - 1, last.top + last.height / 2],
      ] as const;
    }
    return null;
  }, DRAFTED);
  const [start, end] = assertPresent(ends, `${DRAFTED} not found in ${PARAGRAPH}`);
  await drag(page, start, end);
  await page.keyboard.press("c");
  await within(page, COMMENT_BOX);
  await page.keyboard.type("Is this the cold-week figure?");
  await away(page);
}

async function chosen(page: Playwright.Page): Promise<void> {
  await scrolled(page, OPTION);
}

async function chosenOpen(page: Playwright.Page): Promise<void> {
  await scrolled(page, OPTION);
  await page.locator(OPTION_MARKER).first().click();
  await cardOpen(page);
  await away(page);
}

async function atWork(page: Playwright.Page, ctx: DriveContext): Promise<void> {
  const client = await watched(ctx);
  const asked = await client.post({
    kind: "comment",
    attempt: "marks-gallery-at-work",
    text: "Can this say what the 20°C assumes?",
    anchor: { element: "heat-fabric-note" },
  });
  await asAgent(ctx, "task", "status", [
    String(asked["id"]),
    "running",
    "--text",
    "Rewording the note",
  ]);
  await page.locator(".lf-at-work-bar").waitFor();
  await scrolled(page, PARAGRAPH);
}

async function comparing(page: Playwright.Page, ctx: DriveContext): Promise<void> {
  const served = ctx.requireServed();
  const source = path.join(served.directory, "index.html");
  const text = fs.readFileSync(source, "utf8");
  if (!text.includes(REWORDED)) {
    throw new Error(`the sample no longer says ${JSON.stringify(REWORDED)}`);
  }
  fs.writeFileSync(source, text.replace(REWORDED, "The surveyor’s estimates"), "utf8");
  await asAgent(ctx, "page", "stamp", ["--text", "Reworded the fabric note's opening"]);
  await waitUntilReady(page, await served.client.state());
  await openVersions(page);
  await page.keyboard.press("v");
  await page.locator(".lf-change-bar").first().waitFor();
  await scrolled(page, PARAGRAPH);
  await away(page);
}

async function changeEntry(page: Playwright.Page, ctx: DriveContext): Promise<void> {
  await comparing(page, ctx);
  await keyboardModality(page);
  const entry = page.locator(PARAGRAPH_MARKER).last();
  await entry.focus();
  await ctx.expect(entry).toBeFocused();
  await scrolled(page, PARAGRAPH);
}

// --- Tile table ---

interface MarkTile extends GalleryItem {
  readonly drive: StateDriver;
  readonly box: string;
  readonly seed: SeedName;
  readonly edge: "left" | "right";
  readonly shift: readonly [number, number];
}

const tile = (
  name: string,
  caption: string,
  alt: string,
  drive: StateDriver,
  box: string,
  opts?: {
    readonly seed?: SeedName;
    readonly edge?: "left" | "right";
    readonly shift?: readonly [number, number];
  },
): MarkTile => ({
  name,
  caption,
  alt,
  drive,
  box,
  seed: opts?.seed ?? "comments",
  edge: opts?.edge ?? "left",
  shift: opts?.shift ?? [0, 0],
});

// A panel's row stands inside the panel, so its tile starts nearer it than `PAD`.
const ROW = [8, 8] as const;

const GROUPS: ReadonlyArray<GallerySection<MarkTile>> = [
  {
    id: "paragraph",
    title: "Where do my keys go?",
    lede: "The ring marks focus. Violet marks a comment’s subject.",
    items: [
      tile(
        "h-paragraph",
        "Escape from Comment",
        "Green ring around the paragraph",
        paragraphAfterEscape,
        PARAGRAPH,
      ),
      tile(
        "a-here",
        "Open the paragraph’s thread",
        "Violet brackets around the paragraph",
        threadOpen,
        PARAGRAPH,
      ),
      tile(
        "w-rest",
        "Commented words at rest",
        "Pale violet highlight on the phrase",
        atRest,
        PARAGRAPH,
        { shift: [190, 0], seed: "words" },
      ),
      tile(
        "e-selection",
        "Select text in the browser",
        "Native selection over the words",
        selected,
        PARAGRAPH,
      ),
    ],
  },
  {
    id: "choice",
    title: "What did I choose?",
    lede: "The check stays when focus moves. Brackets can mark the list or one answer.",
    items: [
      tile(
        "h-option",
        "Tab · unchosen, thread on list",
        "Focus inside the list’s brackets, with no check",
        optionByTab,
        OPTION,
        { edge: "right" },
      ),
      tile(
        "c-tab",
        "Tab · chosen answer",
        "Check and green ring together",
        optionByTab,
        OPTION,
        { seed: "chosen", edge: "right" },
      ),
      tile(
        "c-chosen",
        "Saved answer at rest",
        "Check and tint without a ring",
        chosen,
        OPTION,
        { seed: "chosen", edge: "right" },
      ),
      tile(
        "c-chosen-here",
        "Open the answer’s thread",
        "Check inside the thread’s brackets",
        chosenOpen,
        OPTION,
        { seed: "chosen", edge: "right" },
      ),
    ],
  },
  {
    id: "location",
    title: "Where am I?",
    lede: "Only the question takes the keys. Its ring takes the place of its margin bar.",
    items: [
      tile(
        "h-question",
        "Press q · question focused",
        "Focus ring on the question",
        question,
        QUESTION,
      ),
      tile(
        "h-entry",
        "Same press, in the margin",
        "Thin green border on the matching icon",
        question,
        ".lf-margin-face[data-lf-target-selected]",
        { shift: [-90, 0] },
      ),
      tile(
        "h-version",
        "Versions · displayed revision",
        "The row for the version on display",
        versionsOpen,
        '.lf-fp-version [aria-current="location"]',
        { shift: ROW },
      ),
      tile(
        "h-search",
        "Search · current match for “the”",
        "Green current match among yellow ones",
        searchMatch,
        PARAGRAPH,
      ),
    ],
  },
  {
    id: "unread",
    title: "What’s unread?",
    lede: "The blue dot stays through hover and keyboard focus.",
    items: [
      tile(
        "e-marker",
        "Unread thread at rest",
        "Blue dot on the thread’s margin marker",
        atRest,
        PARAGRAPH_MARKER,
        { edge: "right", shift: [0, -8] },
      ),
      tile(
        "a-trace",
        "Point at its marker",
        "Brackets on the paragraph beside the unread dot",
        markerPointed,
        PARAGRAPH_MARKER,
        { edge: "right", shift: [0, -8] },
      ),
      tile(
        "h-marker",
        "Focus the marker",
        "Green ring and unread dot beside the brackets",
        markerByTab,
        PARAGRAPH_MARKER,
        { edge: "right", shift: [0, -8] },
      ),
      tile(
        "e-panel",
        "Look in the panel",
        "Unread dot beside the Questions count",
        atRest,
        ".lf-fp-row:visible",
        { edge: "right", shift: [-8, 8] },
      ),
    ],
  },
  {
    id: "thread",
    title: "What does the thread refer to?",
    lede: "A Threads row points to a whole paragraph or just the words in violet.",
    items: [
      tile(
        "h-row",
        "Hover a focused Threads row",
        "Green ring and violet fill on the row",
        (page) => rowPointed(page),
        POINTED_ROW,
        { shift: ROW },
      ),
      tile(
        "a-hover",
        "Its paragraph on the page",
        "Brackets around the paragraph",
        (page) => rowPointed(page),
        PARAGRAPH,
      ),
      tile(
        "w-pointed",
        "Point at a phrase’s row",
        "A stronger violet highlight on the words",
        wordsPointed,
        PARAGRAPH,
        { shift: [190, 0], seed: "words" },
      ),
      tile(
        "w-here",
        "Open the phrase’s thread",
        "The same stronger highlight on the words",
        threadOpen,
        PARAGRAPH,
        { shift: [190, 0], seed: "words" },
      ),
    ],
  },
  {
    id: "compose",
    title: "Am I reading or writing?",
    lede: "The ring moves into the reply field. Violet also marks a draft’s subject.",
    items: [
      tile(
        "h-card",
        "Press q, then t",
        "Green ring around the thread card",
        threadCard,
        CARD,
      ),
      tile(
        "h-reply",
        "Press c in the card",
        "Green ring inside the reply field",
        replyField,
        `${CARD} .lf-compose-field`,
      ),
      tile(
        "a-pending",
        "Draft on a paragraph",
        "Violet brackets around the paragraph",
        pending,
        PARAGRAPH,
      ),
      tile(
        "w-draft",
        "Draft on selected words",
        "Strong violet highlight on the words",
        wordsDraft,
        PARAGRAPH,
        { shift: [120, 0], seed: "words" },
      ),
    ],
  },
  {
    id: "aim",
    title: "Where would I comment?",
    lede: "A tint previews the target. Hints and guides distinguish the modes.",
    items: [
      tile(
        "a-aim",
        "Hold Alt over the paragraph",
        "Violet brackets and a pale fill",
        aimed,
        PARAGRAPH,
        { shift: [0, -8] },
      ),
      tile(
        "a-select",
        "Point in Select",
        "Aimed paragraph beside letter hints",
        selectAim,
        PARAGRAPH,
        { shift: [-32, -8] },
      ),
      tile(
        "a-design",
        "Point in Design",
        "Aimed paragraph with a label and guides",
        designAim,
        PARAGRAPH,
        { shift: [0, -16] },
      ),
      tile(
        "h-hint",
        "Press Tab in Select",
        "Green ring on the current letter hint",
        selectHint,
        PARAGRAPH,
        { shift: [-32, -8] },
      ),
    ],
  },
  {
    id: "activity",
    title: "What changed?",
    lede: "A bar marks work or a change. Grey brackets point to the subject.",
    items: [
      tile(
        "e-work",
        "Agent working on the paragraph",
        "Blue bar beside the paragraph",
        atWork,
        ".lf-at-work-bar",
        { shift: [-8, 0], seed: "none" },
      ),
      tile(
        "e-change",
        "Compare versions",
        "Grey bar beside the changed paragraph",
        comparing,
        ".lf-change-bar",
        { shift: [-8, 0], seed: "none" },
      ),
      tile(
        "a-change",
        "Focus the change’s entry",
        "Grey brackets beside the change bar",
        changeEntry,
        PARAGRAPH,
        { shift: [-8, 0], seed: "none" },
      ),
      tile(
        "a-action",
        "Focus a reaction · m, e, Tab",
        "A reaction has focus and its target has grey brackets",
        reactionTarget,
        QUESTION,
        { edge: "right", shift: [70, 0] },
      ),
    ],
  },
];

const TILES: ReadonlyArray<MarkTile> = GROUPS.flatMap((group) => group.items);

const STYLE = `<style>
  .gallery {
    container-type: inline-size;
  }
  .gallery section {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--lf-sp-3);
    align-items: start;
    max-inline-size: 104rem;
    margin-inline: auto;
    padding-block: var(--lf-sp-3);
    border-block-start: 1px solid var(--lf-rule);
  }
  .gallery header {
    grid-column: 1 / -1;
  }
  .gallery h2 {
    font: 650 1rem/1.25 var(--lf-sans);
    margin: 0;
  }
  .gallery p, .gallery figcaption {
    font: .875rem/1.35 var(--lf-sans);
    margin: var(--lf-sp-1) 0 0;
  }
  .gallery p {
    color: var(--lf-muted);
  }
  .gallery figure {
    min-inline-size: 0;
    margin: 0;
  }
  .gallery figure > img {
    box-shadow: none;
    border-radius: 0;
    display: block;
    inline-size: 100%;
    block-size: auto;
  }
  @container (min-width: 31rem) {
    .gallery section { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  @container (min-width: 53rem) {
    .gallery section { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  }
  @container (min-width: 66rem) {
    .gallery section { grid-template-columns: 12rem repeat(4, minmax(0, 1fr)); }
    .gallery header { grid-column: 1; }
  }
</style>`;

export default makeGalleryCommand({
  command: "marks",
  slot: "marks-gallery",
  description:
    "Compare Leaf's focus, comment, choice, and activity marks on the heat-loss sample and write a gallery to .tmp/marks-gallery/report/index.html.",
  window: WINDOW,
  title: "Marks",
  pageDescription: "Compare focus, comments, choices and activity on one page.",
  style: STYLE,
  displaySize: TILE,
  sections: GROUPS,
  intro: (commits) => {
    const against = commits.base
      ? ` Compare changed tiles with ${commits.base.slice(0, 10)}.`
      : "";
    return (
      `Read across each row to compare marks on the heat-loss example, drawn in Chromium\n` +
      `at 2× in the light scheme on this tree (${commits.head.slice(0, 10)}).${against}\n` +
      `Regenerate with <code>uv run leaf-dev marks --base</code>.`
    );
  },
  visits: (outDir): ReadonlyArray<GalleryVisit> => {
    for (const [name, events] of Object.entries(SEEDS)) {
      fs.writeFileSync(
        path.join(outDir, `${name}.jsonl`),
        events.map((event) => `${JSON.stringify(event)}\n`).join(""),
        "utf8",
      );
    }

    const [width, height] = TILE;
    return TILES.map((entry) => ({
      name: entry.name,
      items: [entry.name],
      source: SOURCE,
      log: path.join(outDir, `${entry.seed}.jsonl`),
      drive: entry.drive,
      read: async (page) => {
        const box = await page.locator(entry.box).first().boundingBox();
        if (box === null) throw new Error(`${entry.box} draws no box`);
        const rawX =
          (entry.edge === "left" ? box.x - PAD : box.x + box.width + PAD - width) +
          entry.shift[0];
        const rawY = box.y - PAD + entry.shift[1];
        const x =
          Math.round(SCALE * Math.min(Math.max(0, rawX), WINDOW.size[0] - width)) /
          SCALE;
        const y =
          Math.round(SCALE * Math.min(Math.max(0, rawY), WINDOW.size[1] - height)) /
          SCALE;
        return {
          [entry.name]: await takeScreenshot(page, { x, y, width, height }),
        };
      },
    }));
  },
});
