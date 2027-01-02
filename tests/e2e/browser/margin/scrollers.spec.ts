/** How a margin row follows its target through scrolling panes, shadow-tree scrollers,
 *  sticky and fixed boxes, hidden tabs, content laid out but not shown, and authored
 *  anchor scopes. */
import type { Locator, Page } from "playwright/test";
import type * as MarginScrollers from "../../../in_page/margin_scrollers.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { PANEL_PAGE } from "../../harness/pages.ts";
import { readMark } from "../../harness/rings.ts";
import { leafPage, type ServeFixture } from "../../harness/serve.ts";
import {
  expectNear,
  marginsLaidOut,
  openNewPage,
  openPage,
  paneScrollBehavior,
  rendered,
  resized,
  scrollSettled,
  wordBox,
} from "../../harness/waits.ts";
import {
  assertFollowsInEveryFrame,
  dispatchResizes,
  FOLLOWER_MARK,
  PANE_PIN_PAGE,
  rowFor,
  scrollInstant,
  serveQuestionCommented,
  SUBJECT_MARK,
  wheelStep,
} from "./helpers.ts";
import {
  boxOf,
  center,
  commentOn,
  readEdges,
  rectsMeet,
} from "../../harness/actions.ts";

test.use({ watchShifts: false });

const marginScrollers = inPage<typeof MarginScrollers>(
  "tests/in_page/margin_scrollers.js",
);

type DeepWin = Window & {
  __deep: { target: HTMLElement; inner: HTMLElement; wide: HTMLElement };
};
type NonlinearWin = Window & {
  __nonlinear: { host: HTMLElement; position: string };
};

const SCALED_DECK_PAGE = leafPage(
  "a scaled deck",
  '<h1>Deck</h1><div style="position: relative; height: 480px">' +
    '<div style="position: absolute; left: 50%; top: 50%; width: 960px; height: 700px;' +
    ' padding: 40px; transform: translate(-50%, -50%) scale(0.6)">' +
    `<div id="words" style="height: 240px; overflow: auto">${"A line of the slide's notes.<br>".repeat(4)}` +
    `Words on a slide the deck has translated and scaled to fit its stage.${"<br>A further line of the slide's notes.".repeat(30)}` +
    '</div><pre id="command"><code>pnpm run test:e2e tests/e2e/browser/margin/scrollers.spec.ts</code></pre></div></div>' +
    "<p>Prose after the deck, so the page scrolls.</p>".repeat(40),
);

const WIDENED_TABLE_PAGE = leafPage(
  "a widened table",
  "<h1>Seats</h1><p>A paragraph at the measure, long enough to fill the column it " +
    "stands in from one edge to the other.</p>" +
    '<table id="grid" data-width="wide"><thead><tr><th></th><th>Caret elsewhere</th>' +
    "<th>Caret in the field</th></tr></thead><tbody>" +
    ("<tr><th>No view open</th><td>The field's placeholder says it, in place of the " +
      "agent's status, for as long as the walk stands there.</td><td>The line over the " +
      "field says it. It takes its own room in the panel, so it covers nothing.</td></tr>") +
    '<tr><th>Command</th><td colspan="2"><pre id="command"><code>pnpm run test:e2e</code></pre></td></tr>' +
    `</tbody></table>${"<p>Prose after the table, so the page scrolls.</p>".repeat(40)}`,
);

const listing = (
  lines: readonly string[],
  layout: "workspace" | "column" = "workspace",
) =>
  leafPage(
    "a code block that scrolls",
    "<div><h1>Listing</h1><p>A paragraph above the block, long enough to fill the " +
      `column it stands in from one edge to the other.</p><pre id="listing"><code>${lines.join("\n")}</code></pre></div>`,
    {
      head: "<style>pre code { display: block; overflow: auto; max-height: 400px; white-space: pre; }</style>",
      layout,
    },
  );

const SHORT_NEIGHBORS = Array.from({ length: 40 }, (_, idx) => {
  const i = idx + 1;
  if (i === 8) return "    total = sum(weights)  # the commented line";
  return i % 2 ? `def step_${i}(x):` : `    return x + ${i}`;
});

const LONG_NEIGHBORS = Array.from(
  { length: 40 },
  (_, idx) =>
    `    total += step_${String(idx + 1).padStart(2, "0")}(sample_values, weight=${idx + 1})`,
);

const FIRST_LINE_LISTING = [
  "configuration = load_settings(path, defaults, overrides, environment, profile_name)",
  "short_second = 1",
  "third = 2",
];

const SLIDE_PAGE = leafPage(
  "a code block on a slide",
  '<div><h1>Deck</h1><div style="position: relative; height: 420px">' +
    '<div id="slide" style="position: absolute; left: 50%; top: 50%; width: 960px;' +
    ` transform: translate(-50%, -50%) scale(0.6)"><pre id="listing"><code>${FIRST_LINE_LISTING.join("\n")}</code></pre></div></div></div>`,
  { layout: "workspace" },
);

const PARAGRAPH =
  "<p>The export writes one file per tenant each night, and the archive would roll" +
  " every tenant into a partitioned bundle that the reader opens lazily by key range.</p>";

const SEATED_PANE_PAGE = leafPage(
  "an Ask seated in a pane",
  '<header><h1 id="t">Pane pins</h1></header><div id="seat-panes">' +
    `<lf-pane id="seat-pane" label="Left"><div>${PARAGRAPH.repeat(2)}` +
    '<section id="seat-ask"><h3 id="seat-ask-h">Should the nightly export keep writing one file per' +
    " tenant or roll every tenant up into one archive tonight</h3>" +
    '<lf-group id="seat-group" label="Nightly export"><lf-options id="seat-choice">' +
    '<lf-option id="sa" label="One file per tenant"><strong>One file per tenant</strong></lf-option>' +
    '<lf-option id="sb" label="One archive"><strong>One archive</strong></lf-option>' +
    `</lf-options></lf-group></section>${PARAGRAPH.repeat(8)}</div></lf-pane>` +
    '<lf-pane id="seat-beside" label="Right"><div><p>A short pane beside it.</p></div></lf-pane></div>',
  {
    head: "<style>#seat-panes { display: grid; grid-template-columns: 1fr 1fr; gap: var(--lf-sp-4); } #seat-ask h3 { text-align: justify; }</style>",
    layout: "workspace",
  },
);

const filler = (n: number, suffix = "a line of reading.") =>
  Array.from({ length: n }, (_, i) => `<p>Filler paragraph ${i}, ${suffix}</p>`).join(
    "",
  );

const LOG_ROW_FILLER = filler(20, "long enough to occupy a line of reading.");
const LOG_ROW_PAGE = leafPage(
  "a comment in a bounded log",
  `<h1 id="t">Deploy</h1>${LOG_ROW_FILLER}<div id="log" data-scrollable="end">` +
    Array.from(
      { length: 60 },
      (_, n) =>
        `<p id="entry-${n}">Entry ${n}: the deploy copied shard ${n} to the new key.</p>`,
    ).join("") +
    `</div>${LOG_ROW_FILLER}`,
);

const TAB_PIN_PAGE = leafPage(
  "a comment behind a tab",
  `<h1 id="t">Views</h1><lf-tabs id="views">
  <lf-tab id="first-view" label="First"><p id="shown-para">Shown first.</p></lf-tab>
  <lf-tab id="second-view" label="Second"><p id="behind">Behind the second tab.</p></lf-tab>
</lf-tabs>`,
);

const DECK_PAGE = leafPage(
  "a deck that moves its slides with transitions",
  `<header><h1>Deck</h1><details id="notes"><summary>Notes</summary><p id="note">A note for the speaker.</p></details></header>
<div id="deck">
  <section id="slide-one" class="present"><h2>First</h2><p>The slide showing now.</p></section>
  <section id="slide-two" class="future"><h2>Second</h2><p>Below it, still hidden.</p></section>
  <section id="slide-three" class="past"><h2>Third</h2><p>Above the deck's box.</p></section>
</div>`,
  {
    head: `<style>
  #deck { position: relative; overflow: hidden; height: 360px; }
  #deck > section { position: absolute; top: 40px; width: 100%; transition: visibility 0.2s, transform 0.2s; }
  #deck > .future { visibility: hidden; transform: translateY(150%); }
  #deck > .past { transform: translateY(-400px); }
</style>`,
    layout: "workspace",
  },
);

const STRIP_FILL = filler(40);

const STRIP_PIN_PAGE = leafPage(
  "a pin under a stuck tab strip",
  `<lf-tabs id="views"><lf-tab id="first-view" label="First">
    ${STRIP_FILL.slice(0, 600)}<p id="under-strip">A finding the strip will stand over.</p>
    <pre id="under-code"><code>let answer = 42;\nlet question = unknown;</code></pre>${STRIP_FILL}
  </lf-tab><lf-tab id="second-view" label="Second"><p>Second.</p></lf-tab></lf-tabs>`,
  { layout: null },
);

const DRAWN_PAGE = leafPage(
  "a drawing that never rests",
  `<h1>Drawing</h1><p id="above">A paragraph above the drawing, with a comment.</p>
<figure id="figure"><svg id="drawing" viewBox="0 0 300 100" width="300" height="100">
  <circle id="mark" cx="50" cy="50" r="9"/><g id="join"></g></svg></figure>
<p id="below">A paragraph below the drawing, with a comment.</p>`,
);

async function openBoundedPane(
  page: Page,
  url: string,
  paneId = "pin-pane",
  width = 1280,
  height = 720,
): Promise<void> {
  await openPage(page, url);
  await resized(page, width, height);
  await paneScrollBehavior(page.locator(`#${paneId}`), "bounded");
  await marginsLaidOut(page);
}

function scrollAndWait(locator: Locator, top: number): Promise<void> {
  return locator.evaluate(async (el, y) => {
    const ended = new Promise<void>((r) =>
      el.addEventListener("scrollend", () => r(), { once: true }),
    );
    el.scrollTop = y;
    await ended;
  }, top);
}

function rowInScroller(page: Page, targetId: string, scrollerSelector: string) {
  return page.evaluate(
    ([id, boxSel]) => {
      const row = document.querySelector(`[data-lf-margin-for="${id}"]`)!;
      const box = document.querySelector(boxSel)!.getBoundingClientRect();
      const r = row.getBoundingClientRect();
      const marker = row.querySelector<HTMLElement>(".lf-margin-marker");
      const hit = document.elementFromPoint(
        (r.left + r.right) / 2,
        (r.top + r.bottom) / 2,
      );
      return {
        above: r.bottom <= box.top + 1,
        below: r.top >= box.bottom - 1,
        inBand: r.top >= box.top - 1 && r.top < box.bottom,
        hit: row.contains(hit),
        tabIndex: marker ? marker.tabIndex : null,
      };
    },
    [targetId, scrollerSelector] as const,
  );
}

async function pinOnLine(page: Page, quote: string) {
  const line = await wordBox(page.locator("#listing code"), quote);
  return page.evaluate(
    ([lineTop, lineBottom]) => {
      const box = document.querySelector("#listing code")!.getBoundingClientRect();
      const row = document.querySelector('[data-lf-margin-for="listing"]')!;
      const pin = row.getBoundingClientRect();
      const middle = (pin.top + pin.bottom) / 2;
      return {
        offset: [pin.left - box.left, pin.top - lineTop] as const,
        onLine: middle >= lineTop && middle <= lineBottom,
        inBox: pin.left >= box.left && pin.right <= box.right,
        shown: !row.classList.contains("lf-withheld"),
      };
    },
    [line.y, line.y + line.height] as const,
  );
}

async function outlineAndCopyStandOn(
  page: Page,
  hovered: Locator,
  outlined: string,
): Promise<void> {
  await hovered.hover();
  await page.keyboard.down("Alt");
  const target = page.locator(outlined);
  await expect(target).toHaveAttribute("data-lf-aimed", "");
  const mark = await readMark(target);
  await page.keyboard.up("Alt");
  expect(mark?.style).toBe("solid");

  const code = await readEdges(page.locator("#command"));
  await page.mouse.move(code.left + 5, (code.top + code.bottom) / 2);
  const copy = page.locator(".lf-code-copy");
  await expect(copy).toHaveCSS("opacity", "1");
  const corner = await readEdges(copy);
  expect(code.right - corner.right).toBeGreaterThanOrEqual(0);
  expect(code.right - corner.right).toBeLessThanOrEqual(8);
  expect(corner.top - code.top).toBeGreaterThanOrEqual(0);
  expect(corner.top - code.top).toBeLessThanOrEqual(8);
}

async function answeredComment(
  served: Awaited<ReturnType<ServeFixture>>,
  text: string,
  element: string,
): Promise<string> {
  const { id } = await served.postEvent(commentOn(element, text));
  await served.appendEvent({
    kind: "reply",
    author: "agent",
    agent: "Claude",
    parent: id,
    responds: id,
    revision: 1,
    text: "Noted.",
  });
  return id;
}

test("a comment follows a target that escapes an intermediate clip", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Escaping a clip",
      '<h1>Evidence</h1><div style="position:relative;height:360px">' +
        '<div style="overflow:hidden;width:140px;height:80px">' +
        '<button id="target" style="position:absolute;left:240px;top:100px;width:160px;height:60px">Escaped target</button></div></div>',
    ),
    { events: [commentOn("target")] },
  );
  await openPage(page, served.url);
  await marginsLaidOut(page);
  await page.getByRole("button", { name: "Escaped target", exact: true }).click();
  const row = rowFor(page, "target");
  await expect(row).toBeVisible();
  await row.locator(".lf-margin-marker").click();
  await expect(page.locator(".lf-margin-preview .lf-page-thread")).toBeVisible();
});

test("the margin keeps its page coordinate while the user scrolls", async ({
  page,
  serve,
}) => {
  const served = await serveQuestionCommented(serve);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const marker = page.locator('.lf-margin-marker[data-lf-kinds~="comment"]');
  const target = page.locator("#bracket");
  const offset = async () =>
    (await marker.boundingBox())!.y - (await target.boundingBox())!.y;
  const before = await offset();
  await page.evaluate(() =>
    document.scrollingElement!.scrollBy({ top: 320, behavior: "instant" }),
  );
  await marginsLaidOut(page);
  expectNear(await offset(), before, 1);
});

test("a passage's row moves with the page's scroll in the task that scrolls", async ({
  page,
  serve,
}) => {
  const text = Array.from(
    { length: 120 },
    (_, i) => `Sentence number ${i} says something about the release.`,
  ).join(" ");
  const served = await serve(
    leafPage(
      "Passage rows",
      `<h1>Passage rows</h1><p id="long">${text} Finally the last words land.</p><div style="height: 100vh"></div>`,
    ),
    { events: [commentOn("long", "A comment on this.", "the last words land")] },
  );
  await openPage(page, served.url);
  const row = rowFor(page, "long");
  for (const [width, height, place] of [
    [390, 844, "pin"],
    [1440, 900, "rail"],
  ] as const) {
    await test.step(`width=${width}`, async () => {
      await resized(page, width, height);
      await scrollInstant(page, 0);
      await marginsLaidOut(page);
      await expect(row).toHaveAttribute("data-lf-place", place);
      const read = await page.evaluate(() => {
        const marker = document.querySelector(
          '[data-lf-margin-for="long"] .lf-margin-marker',
        )!;
        const node = document.getElementById("long")!.firstChild as Text;
        const words = document.createRange();
        words.setStart(node, node.data.indexOf("the last words land"));
        words.setEnd(node, node.data.length);
        const line = () => words.getClientRects()[0]!.top;
        const before = marker.getBoundingClientRect().top - line();
        scrollBy({ top: line() - innerHeight / 3, behavior: "instant" });
        const box = marker.getBoundingClientRect();
        const hit = document.elementFromPoint(
          (box.left + box.right) / 2,
          line() + before + box.height / 2,
        );
        return { before, after: box.top - line(), reached: marker.contains(hit) };
      });
      expectNear(read.after, read.before, 1, read);
      expect(read.reached).toBe(true);
    });
  }
});

test("a keyboard arrival brings its card once its row is shown", async ({
  page,
  serve,
}) => {
  const item =
    '<lf-group id="work" label="Choose"><lf-options id="options">' +
    '<lf-option id="yes">Yes</lf-option><lf-option id="no">No</lf-option></lf-options></lf-group>';
  const served = await serve(
    PANE_PIN_PAGE.replace('<p id="pane-end">The last finding.</p>', item),
  );
  const left = await answeredComment(served, "First finding", "pane-top");
  const root = await answeredComment(served, "Ask discussion", "work");
  await openBoundedPane(page, served.url);

  expect(await rowInScroller(page, "work", "#pin-pane > div")).toMatchObject({
    below: true,
    hit: false,
  });
  await page.keyboard.press("t");
  const leaving = page.locator(
    `.lf-margin-preview .lf-page-thread[data-lf-thread="${left}"]`,
  );
  await expect(leaving).toBeFocused();
  await page.keyboard.press("q");
  await expect(page.locator("#work")).toBeFocused();
  await expect(leaving).toHaveCount(0);
  await expect(
    page.locator(`.lf-margin-preview .lf-page-thread[data-lf-thread="${root}"]`),
  ).toBeVisible();
  await scrollSettled(page, "#pin-pane > div");
  await rendered(page);
  expect(await rowInScroller(page, "work", "#pin-pane > div")).toMatchObject({
    inBand: true,
    hit: true,
  });
  await expect(page.locator("#work")).toBeFocused();
});

test("a pin in a pane scrolls with it and leaves with its target", async ({
  page,
  serve,
}) => {
  const served = await serve(PANE_PIN_PAGE, {
    events: [commentOn("pane-top"), commentOn("pane-end")],
  });
  await openBoundedPane(page, served.url);
  await expect(
    page.locator('.lf-margin-lane [data-lf-margin-for="pane-top"]'),
  ).toHaveAttribute("data-lf-place", "pin");

  const inPane = (id: string) => rowInScroller(page, id, "#pin-pane > div");
  expect(await inPane("pane-top")).toMatchObject({
    inBand: true,
    hit: true,
    tabIndex: 0,
  });
  expect(await inPane("pane-end")).toMatchObject({
    below: true,
    hit: false,
    tabIndex: -1,
  });

  const moved = await marginScrollers.call("scrollPaneTop", page, 40);
  expectNear(moved.after, moved.before, 1, moved);
  expect(moved.laidOut).toBe(0);

  const body = page.locator("#pin-pane > div");
  const scrollBody = async (to: number | "end") => {
    await body.evaluate(
      (el, y) => (el.scrollTop = y === "end" ? el.scrollHeight : y),
      to,
    );
    await rendered(page);
  };
  await scrollBody(900);
  expect(await inPane("pane-top")).toMatchObject({
    above: true,
    hit: false,
    tabIndex: -1,
  });

  await scrollBody(0);
  expect(await inPane("pane-top")).toMatchObject({ inBand: true, hit: true });

  await scrollBody("end");
  expect(await inPane("pane-end")).toMatchObject({ inBand: true, hit: true });
  const [rowBox, targetBox] = await Promise.all([
    readEdges(rowFor(page, "pane-end")),
    readEdges(page.locator("#pane-end")),
  ]);
  expect(
    Math.abs(rowBox.top - targetBox.top) < 2 && rowBox.left < targetBox.right + 40,
  ).toBe(true);
});

test(
  "marks stand on a scaled slide in every engine",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(SCALED_DECK_PAGE, {
      events: [commentOn("words", "A comment on this.", "translated and scaled")],
    });
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    await marginsLaidOut(page);

    const readSlide = async () => {
      const [wordsBox, [rowTop, shown]] = await Promise.all([
        wordBox(page.locator("#words"), "translated and scaled"),
        rowFor(page, "words").evaluate(
          (row) =>
            [
              row.getBoundingClientRect().top,
              !row.classList.contains("lf-withheld"),
            ] as const,
        ),
      ]);
      return { offset: rowTop - wordsBox.y, words: wordsBox.y, shown };
    };

    const before = await readSlide();
    expect(before.shown && Math.abs(before.offset) <= 2).toBe(true);
    await page.evaluate(() => document.scrollingElement!.scrollBy(0, 120));
    await marginsLaidOut(page);
    const after = await readSlide();
    expectNear(after.words, before.words - 120, 1, after);
    expectNear(after.offset, before.offset, 1, { before, after });

    await scrollAndWait(page.locator("#words"), 60);
    await rendered(page);
    const scrolled = await readSlide();
    expectNear(scrolled.words, after.words - 36, 1, scrolled);
    expect(scrolled.shown).toBe(true);
    expectNear(scrolled.offset, before.offset, 1, { before, scrolled });
    await outlineAndCopyStandOn(page, page.locator("#words"), "#words");
  },
);

test(
  "marks stand on a widened table in every engine",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(WIDENED_TABLE_PAGE, {
      events: [commentOn("grid", undefined, "Caret in the field")],
    });
    await openPage(page, served.url);
    await resized(page, 1728, 999);
    await marginsLaidOut(page);
    const header = page.locator("#grid thead th").nth(2);
    const read = async () => {
      const [pin, words] = await Promise.all([
        page.locator(".lf-margin-cluster").boundingBox(),
        header.boundingBox(),
      ]);
      return { x: pin!.x - words!.x, y: pin!.y - words!.y, words: words! };
    };
    const before = await read();
    expect(before.x).toBeGreaterThanOrEqual(0);
    expect(before.x).toBeLessThanOrEqual(before.words.width);
    await page.evaluate(() => document.scrollingElement!.scrollBy(0, 120));
    await marginsLaidOut(page);
    const after = await read();
    expectNear(after.words.y, before.words.y - 120, 1, after);
    expectNear(after.x, before.x, 1, { before, after });
    expectNear(after.y, before.y, 1, { before, after });
    await outlineAndCopyStandOn(page, header, "#grid");
  },
);

test(
  "rows follow a pane and a shadow scroller in every engine",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(PANE_PIN_PAGE, { events: [commentOn("pane-top")] });
    await openBoundedPane(page, served.url);
    await marginScrollers.call("offerDeepInPane", page);
    await marginsLaidOut(page);
    const before = await marginScrollers.call("paneAndDeep", page);
    await page.evaluate(() => {
      document.querySelector("#pin-pane > div")!.scrollTop = 40;
      (window as unknown as DeepWin).__deep.inner.scrollTop = 20;
    });
    await rendered(page);
    const after = await marginScrollers.call("paneAndDeep", page);
    expect([before.shown, after.shown]).toEqual([true, true]);
    expectNear(after.pane, before.pane, 1, { before, after });
    expectNear(after.deep, before.deep, 1, { before, after });
  },
);

test(
  "a pin on a line of a scrolling code block marks that line",
  { tag: ["@firefox", "@webkit"] },
  async ({ browser, serve }) => {
    const cases = [
      ["short-neighbors", SHORT_NEIGHBORS, "total = sum(weights)", 1280, "workspace"],
      [
        "long-neighbors",
        LONG_NEIGHBORS,
        "step_09(sample_values, weight=9)",
        1280,
        "workspace",
      ],
      ["phone", LONG_NEIGHBORS, "step_09(sample_values, weight=9)", 390, "column"],
    ] as const;
    for (const [name, lines, quote, width, layout] of cases) {
      await test.step(name, async () => {
        const served = await serve(listing(lines, layout), {
          events: [commentOn("listing", "A comment on this.", quote)],
        });
        const page = await openNewPage(browser, served.url, {
          viewport: { width, height: 800 },
        });
        await marginsLaidOut(page);
        const before = await pinOnLine(page, quote);
        expect(before).toMatchObject({ shown: true, onLine: true, inBox: true });
        const laidOut = await marginScrollers.call(
          "scrollCodePasses",
          page.locator("#listing code"),
          40,
        );
        const carried = await pinOnLine(page, quote);
        expect(laidOut).toBeLessThanOrEqual(1);
        await marginsLaidOut(page);
        const placed = await pinOnLine(page, quote);
        for (const axis of [0, 1] as const) {
          expectNear(carried.offset[axis], before.offset[axis], 1);
          expectNear(placed.offset[axis], carried.offset[axis], 1);
        }

        const row = rowFor(page, "listing");
        const code = page.locator("#listing code");
        await code.evaluate((el) => (el.scrollTop = 400));
        await expect(row).toHaveClass(/\blf-withheld\b/);
        await code.evaluate((el) => (el.scrollTop = 0));
        await expect(row).not.toHaveClass(/\blf-withheld\b/);
      });
    }
  },
);

test(
  "a pin on lines partly scrolled away stands by one still shown",
  { tag: ["@firefox", "@webkit"] },
  async ({ browser, serve }) => {
    for (const [edge, first] of [
      ["top", 4],
      ["bottom", 24],
    ] as const) {
      await test.step(edge, async () => {
        const quote = LONG_NEIGHBORS.slice(first - 1, first + 7)
          .join("\n")
          .trim();
        const served = await serve(listing(LONG_NEIGHBORS), {
          events: [commentOn("listing", "A comment on this.", quote)],
        });
        const page = await openNewPage(browser, served.url, {
          viewport: { width: 1280, height: 800 },
        });
        await marginsLaidOut(page);

        const firstLine = LONG_NEIGHBORS[first - 1]!.trim();
        const lastLine = LONG_NEIGHBORS[first + 6]!.trim();
        const code = page.locator("#listing code");
        const readPartly = async () => {
          const [topBox, bottomBox] = await Promise.all([
            wordBox(code, firstLine),
            wordBox(code, lastLine),
          ]);
          return page.evaluate(
            ([firstTop, lastBottom]) => {
              const el = document.querySelector("#listing code")!;
              const rect = el.getBoundingClientRect();
              const top = rect.top + el.clientTop;
              const row = document.querySelector('[data-lf-margin-for="listing"]')!;
              const pin = row.getBoundingClientRect();
              const middle = (pin.top + pin.bottom) / 2;
              return {
                shown: !row.classList.contains("lf-withheld"),
                beside:
                  middle >= Math.max(firstTop, top) &&
                  middle <= Math.min(lastBottom, top + el.clientHeight),
                inBox: pin.left >= rect.left && pin.right <= rect.right,
              };
            },
            [topBox.y, bottomBox.y + bottomBox.height] as const,
          );
        };

        const firstRect = await wordBox(code, firstLine);
        const scrollTop = await code.evaluate(
          (el, [firstTop, side]) => {
            const top = el.getBoundingClientRect().top + el.clientTop;
            return (
              el.scrollTop +
              (side === "top"
                ? firstTop - top + 50
                : firstTop - (top + el.clientHeight - 6))
            );
          },
          [firstRect.y, edge] as const,
        );
        await scrollAndWait(code, scrollTop);
        await rendered(page);
        for (const settle of [false, true]) {
          if (settle) await marginsLaidOut(page);
          expect(await readPartly()).toEqual({
            shown: true,
            beside: true,
            inBox: true,
          });
        }

        await code.evaluate((el, side) => {
          el.scrollTop = side === "top" ? el.scrollTop + 400 : 0;
        }, edge);
        await expect(rowFor(page, "listing")).toHaveClass(/\blf-withheld\b/);
      });
    }
  },
);

test(
  "a pin on a code block's first line leaves Copy pressable",
  { tag: ["@firefox", "@webkit"] },
  async ({ browser, serve }) => {
    for (const where of ["column", "moved-slide"] as const) {
      await test.step(where, async () => {
        const source =
          where === "column" ? listing(FIRST_LINE_LISTING, "column") : SLIDE_PAGE;
        const served = await serve(source, {
          events: [commentOn("listing", "A comment on this.", "profile_name)")],
        });
        const page = await openNewPage(browser, served.url, {
          viewport: { width: where === "column" ? 760 : 1280, height: 800 },
        });
        await marginsLaidOut(page);
        if (where === "moved-slide") {
          await page.locator("#slide").evaluate((s) => {
            (s as HTMLElement).style.transform = "translate(-35%, -50%) scale(0.6)";
          });
          await marginsLaidOut(page);
        }
        const row = rowFor(page, "listing");
        await expect(row).not.toHaveClass(/\blf-withheld\b/);
        const pin = await readEdges(row);
        await page.locator("#listing code").hover();
        const copy = page.locator(".lf-code-copy");
        await expect(copy).toHaveCSS("opacity", "1");
        expect(rectsMeet(pin, await readEdges(copy))).toBe(false);
        await copy.click();
      });
    }
  },
);

test(
  "a code block's own pin stands above its corner",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(listing(FIRST_LINE_LISTING, "column"), {
      events: [
        commentOn("listing"),
        commentOn("listing", "On a line.", "short_second = 1"),
      ],
    });
    await openPage(page, served.url);
    await resized(page, 760, 800);
    await marginsLaidOut(page);
    const line = await wordBox(page.locator("#listing code"), "short_second = 1");
    expect(
      await page.evaluate(
        ([lineTop, lineBottom]) => {
          const block = document.getElementById("listing")!.getBoundingClientRect();
          const rows = [
            ...document.querySelectorAll('[data-lf-margin-for="listing"]'),
          ].map((row) => ({
            quoted: (row.getAttribute("aria-label") ?? "").includes("short_second"),
            box: row.getBoundingClientRect(),
          }));
          const own = rows.find((r) => !r.quoted)!.box;
          const lined = rows.find((r) => r.quoted)!.box;
          const mid = (lined.top + lined.bottom) / 2;
          return {
            above: own.bottom <= block.top,
            atCorner: block.right - own.right < 24,
            onLine: mid >= lineTop && mid <= lineBottom,
          };
        },
        [line.y, line.y + line.height] as const,
      ),
    ).toEqual({ above: true, atCorner: true, onLine: true });
  },
);

test(
  "wrapped prose that keeps its spaces seats its pin as prose",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const words =
      "This paragraph keeps its spaces, as a quoted message might. It runs long " +
      "enough to wrap across several lines of the column, and a reader comments on " +
      "a phrase in its first line so the pin's seat shows how wrapped prose is treated.";
    const body =
      "<div><h1>Prose</h1>" +
      [
        ["kept", ' style="white-space: pre-wrap"'],
        ["plain", ""],
      ]
        .map(
          ([section, style]) =>
            `<h2>${section![0]!.toUpperCase()}${section!.slice(1)}</h2><p id="${section}"${style}>${words}</p>` +
            "<p>Words after the paragraph, so the room below it is the same.</p>",
        )
        .join("") +
      "</div>";
    const served = await serve(leafPage("Prose", body, { layout: "workspace" }), {
      events: (["kept", "plain"] as const).map((s) =>
        commentOn(s, "A comment on this.", "as a quoted message"),
      ),
    });
    await openPage(page, served.url);
    await resized(page, 900, 800);
    await marginsLaidOut(page);
    const offsets = await Promise.all(
      (["kept", "plain"] as const).map(async (id) => {
        const [box, pin] = await Promise.all([
          wordBox(page.locator(`#${id}`), "as a quoted message"),
          readEdges(rowFor(page, id)),
        ]);
        return [pin.left - box.x, pin.top - box.y] as const;
      }),
    );
    expectNear(offsets[0]![0], offsets[1]![0], 1, offsets);
    expectNear(offsets[0]![1], offsets[1]![1], 1, offsets);
  },
);

// WebKit draws a scroll before its main thread hears of it, and moves an anchored box only
// once it has (browser/browser-support.md, "A fixed box anchored to what scrolls, in
// WebKit"). Only a Mac shows this: Playwright's WebKit on Linux passes with the bar
// anchored too, so the run that can catch it is `test-macos`.
test(
  "a question's bar scrolls with the page in every frame",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "A question down the page",
        `<h1>Work</h1>${"<p>Before the question, more than a window of it.</p>".repeat(60)}<lf-group id="ask"><h2>Which part first?</h2>
<lf-options id="pick"><lf-option id="one" label="One">The first.</lf-option><lf-option id="two" label="Two">The second.</lf-option></lf-options></lf-group>${"<p>After the question, so the page scrolls.</p>".repeat(60)}`,
        {
          head:
            `<style>#ask { background: ${SUBJECT_MARK}; }` +
            ` .lf-question-bar { background: ${FOLLOWER_MARK} !important;` +
            ` outline: 6px solid ${FOLLOWER_MARK} !important; }</style>`,
        },
      ),
    );
    await openPage(page, served.url);
    await page
      .locator("#ask")
      .evaluate((ask) => ask.scrollIntoView({ block: "center", behavior: "instant" }));
    await expect(page.locator(".lf-question-bar")).toBeVisible();
    await rendered(page);
    await page.mouse.move(600, 500);
    await assertFollowsInEveryFrame(page, ":root");
  },
);

test(
  "a marker in a log takes its press after the pane around the log scrolls",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const lines = (id: string) =>
      Array.from(
        { length: 30 },
        (_, n) => `<p id="${id}-${n}">The export wrote tenant ${n} to its archive.</p>`,
      ).join("");
    const served = await serve(
      leafPage(
        "Export log",
        `<lf-pane id="findings" label="Findings"><div id="findings-body">${lines("before")}
<div id="log" data-scrollable="start" style="--lf-scroll-height: 10rem">${lines("line")}</div>
${lines("after")}</div></lf-pane>`,
        { layout: "workspace" },
      ),
      { events: [commentOn("line-6", "Which tenant?")] },
    );
    await openPage(page, served.url);
    const marker = rowFor(page, "line-6").locator(".lf-margin-marker");
    const turn = async (box: string, by: number, y: number) => {
      await page.mouse.move(200, y);
      await page.mouse.wheel(0, by);
      await scrollSettled(page, box);
      await rendered(page);
    };
    await turn("#findings-body", 960, 200);
    await turn("#log", 200, (await boxOf(page.locator("#log"))).y + 60);
    await turn("#findings-body", -200, 120);
    // Playwright's own click waits for the marker to take a press.
    await page.mouse.click(...(await center(marker)));
    await expect(page.locator(".lf-margin-preview .lf-msg")).toHaveText(
      /Which tenant\?/,
    );
  },
);

test("a pin in a pane paints in the frame its target scrolls", async ({
  page,
  serve,
}) => {
  const marks =
    `<style>#pane-top { background:${SUBJECT_MARK}; }` +
    ` [data-lf-margin-for="pane-top"] { outline:6px solid ${FOLLOWER_MARK} !important; }</style></head>`;
  const served = await serve(PANE_PIN_PAGE.replace("</head>", marks), {
    events: [commentOn("pane-top")],
  });
  await openBoundedPane(page, served.url);
  const target = (await page.locator("#pane-top").boundingBox())!;
  await page.mouse.move(target.x + 40, target.y + 5);
  await assertFollowsInEveryFrame(page, "#pin-pane > div");
});

test("a pin in a pane rides an anchored carrier through boxes that scroll nothing", async ({
  page,
  serve,
}) => {
  const wrappers = {
    rounded: "overflow: hidden; border-radius: 8px",
    table: "overflow-x: auto",
  } as const;
  const source = PANE_PIN_PAGE.replace(
    '<p id="pane-top">The first finding, commented on.</p>',
    Object.entries(wrappers)
      .map(
        ([name, style]) =>
          `<div style="${style}"><p id="${name}">A finding, commented on.</p></div>`,
      )
      .join(""),
  );
  const served = await serve(source, {
    events: Object.keys(wrappers).map((name) => commentOn(name)),
  });
  await openBoundedPane(page, served.url);
  for (const [name, style] of Object.entries(wrappers)) {
    const row = rowFor(page, name);
    await expect(row).toHaveAttribute("data-lf-place", "pin");
    expect(
      await row.evaluate((el) =>
        el.parentElement!.classList.contains("lf-margin-carrier"),
      ),
      style,
    ).toBe(true);
  }
});

test("a bounded region reflows its margin without resizing the page", async ({
  page,
  serve,
}) => {
  const source = PANE_PIN_PAGE.replace(
    "</head>",
    "<style>#pane-top[data-offset] { transform: translateY(24px); }</style></head>",
  );
  const served = await serve(source, { events: [commentOn("pane-top")] });
  await openBoundedPane(page, served.url);
  await rowFor(page, "pane-top").locator("button").first().focus();
  await rendered(page);

  const read = () =>
    page.evaluate(() => {
      const target = document.getElementById("pane-top")!;
      const row = document.querySelector('[data-lf-margin-for="pane-top"]')!;
      const r = row.getBoundingClientRect();
      return {
        top: r.top,
        offset: r.top - target.getBoundingClientRect().top,
        height: document.querySelector("main")!.getBoundingClientRect().height,
        hit: row.contains(
          document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2),
        ),
      };
    });

  for (const change of ["size", "layout"] as const) {
    await test.step(change, async () => {
      const before = await read();
      const target = page.locator("#pane-top");
      if (change === "size") {
        await target.evaluate((el) => {
          (el.previousElementSibling as HTMLElement).style.height = "224px";
        });
      } else {
        await marginScrollers.call("offsetTarget", target);
      }
      await rendered(page);
      const after = await read();
      expect(after.height).toBe(before.height);
      if (change === "size") {
        expectNear(after.top - before.top, 24, 1, { before, after });
        expectNear(after.offset, before.offset, 1, { before, after });
      } else {
        expect(after.top).not.toBe(before.top);
        await marginsLaidOut(page);
        expect(await read()).toEqual(after);
      }
      expect(after.hit).toBe(true);
    });
  }
});

test("a pin in a pane takes one seat at every scroll", async ({ page, serve }) => {
  const served = await serve(SEATED_PANE_PAGE, { events: [commentOn("seat-ask")] });
  await openBoundedPane(page, served.url, "seat-pane", 1024, 600);
  const body = page.locator("#seat-pane > div");
  await expect(
    page.locator('.lf-margin-lane [data-lf-margin-for="seat-ask"]'),
  ).toHaveAttribute("data-lf-place", "pin");

  const seatAt = async (gap: number) => {
    await body.evaluate((el, offset) => {
      const ask = document.getElementById("seat-ask")!;
      el.scrollTop +=
        ask.getBoundingClientRect().top - el.getBoundingClientRect().top - offset;
    }, gap);
    await marginsLaidOut(page);
    await rendered(page);
    return page.evaluate(() => {
      const row = document.querySelector('[data-lf-margin-for="seat-ask"]')!;
      const ask = document.getElementById("seat-ask")!.getBoundingClientRect();
      const pane = document.querySelector("#seat-pane > div")!.getBoundingClientRect();
      const pin = row.getBoundingClientRect();
      return {
        withheld: row.classList.contains("lf-withheld"),
        dx: Math.round(pin.right - ask.right),
        dy: Math.round(pin.top - ask.top),
        hitAbove:
          pin.top < pane.top &&
          row.contains(
            document.elementFromPoint(
              (pin.left + pin.right) / 2,
              Math.min(pin.bottom, pane.top) - 2,
            ),
          ),
      };
    });
  };

  const far = await seatAt(160);
  expect(far.withheld).toBe(false);
  expect(await seatAt(40)).toMatchObject({ dx: far.dx, dy: far.dy });
  expect(await seatAt(2)).toMatchObject({ dx: far.dx, dy: far.dy, hitAbove: false });
});

test("scrolling past a tall target's withheld pin in a pane lays out no margin pass", async ({
  page,
  serve,
}) => {
  const stickyRows = Array.from(
    { length: 120 },
    (_, i) =>
      `<div class="row"><button class="gutter">${i}</button><span>line ${i}</span></div>`,
  ).join("");
  const served = await serve(
    leafPage(
      "a tall pinned section in a pane",
      '<header><h1 id="t">Tall pane</h1></header>' +
        '<lf-pane id="tall-pane" label="Tall"><div class="pane-body"><section id="tall-section">' +
        `<h2>Tall section</h2><p>Summary above a long list.</p><div class="rows">${stickyRows}</div>` +
        "</section></div></lf-pane>",
      {
        head: "<style>.row { display: flex; height: 24px; } .gutter { position: sticky; top: 0; width: 48px; }</style>",
        layout: "workspace",
      },
    ),
    { events: [commentOn("tall-section")] },
  );
  await openBoundedPane(page, served.url, "tall-pane", 1024, 600);
  const body = page.locator("#tall-pane > .pane-body");
  const row = page.locator('.lf-margin-lane [data-lf-margin-for="tall-section"]');
  await expect(row).toHaveAttribute("data-lf-place", "pin");
  await expect(row).not.toHaveClass(/\blf-withheld\b/);

  const seatOffset = () =>
    page.evaluate(() => {
      const r = document
        .querySelector('[data-lf-margin-for="tall-section"]')!
        .getBoundingClientRect();
      const t = document.getElementById("tall-section")!.getBoundingClientRect();
      return { dx: Math.round(r.right - t.right), dy: Math.round(r.top - t.top) };
    });
  const initial = await seatOffset();
  expect(
    await marginScrollers.call("scrollPasses", body, [300, 700, 1200, 1700, 2200]),
  ).toBe(0);
  expect(
    await rowInScroller(page, "tall-section", "#tall-pane > .pane-body"),
  ).toMatchObject({ above: true, hit: false, tabIndex: -1 });

  await body.evaluate((el) => (el.scrollTop = 0));
  await rendered(page);
  expect(
    await rowInScroller(page, "tall-section", "#tall-pane > .pane-body"),
  ).toMatchObject({ inBand: true, hit: true });
  expect(await seatOffset()).toEqual(initial);
});

test("a row follows its target through a scroller inside a shadow tree", async ({
  browser,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  for (const targetTree of ["shadow", "slotted"] as const) {
    await test.step(targetTree, async () => {
      const page = await openNewPage(browser, served.url, {
        viewport: { width: 1440, height: 900 },
      });
      await marginScrollers.call("offerShadowScroller", page, targetTree);
      await rendered(page);
      const before = await marginScrollers.call("deepPlace", page);
      expect(before).toMatchObject({ withheld: false, hit: true });

      const scrollInner = async (top: number, addClass?: string) => {
        await page.evaluate(
          ([y, cls]) => {
            const { inner, target } = (window as unknown as DeepWin).__deep;
            inner.scrollTop = y;
            if (cls) target.classList.add(cls);
          },
          [top, addClass] as const,
        );
        await rendered(page);
        return marginScrollers.call("deepPlace", page);
      };

      if (targetTree === "slotted") {
        const setSlot = async (name: string) => {
          await page.evaluate(
            (s) => ((window as unknown as DeepWin).__deep.target.slot = s),
            name,
          );
          await rendered(page);
          return marginScrollers.call("deepPlace", page);
        };
        const reassigned = await setSlot("moved");
        expect(reassigned).toMatchObject({ withheld: false, hit: true });
        expectNear(reassigned.offset, before.offset, 1);
        expect(await setSlot("deep")).toEqual(before);
      } else {
        await page.evaluate(() =>
          (window as unknown as DeepWin).__deep.inner.firstElementChild!.setAttribute(
            "part",
            "own",
          ),
        );
        await rendered(page);
        expectNear((await scrollInner(10)).offset, before.offset, 1);
        await scrollInner(0);
      }

      expectNear((await scrollInner(20, "after-scroll")).offset, before.offset, 1);
      expect(await scrollInner(200)).toMatchObject({ above: true, hit: false });

      expect(await marginScrollers.call("sideWithheld", page)).toBe(false);
      await page.evaluate(async () => {
        const { wide } = (window as unknown as DeepWin).__deep;
        const ended = new Promise<void>((done) =>
          wide.addEventListener("scrollend", () => done(), { once: true }),
        );
        wide.scrollLeft = 200;
        await ended;
      });
      await rendered(page);
      expect(await marginScrollers.call("sideWithheld", page)).toBe(true);
    });
  }
});

test("a row in a bounded log stands in the rail inside what the log shows", async ({
  page,
  serve,
}) => {
  const served = await serve(LOG_ROW_PAGE, {
    events: [commentOn("entry-3"), commentOn("entry-55")],
  });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const log = page.locator("#log");
  await log.evaluate((el) => {
    const at = el.getBoundingClientRect();
    document.scrollingElement!.scrollBy({
      top: at.top + at.height / 2 - innerHeight / 2,
      behavior: "instant",
    });
  });
  await scrollSettled(page);
  await marginsLaidOut(page);
  const early = rowFor(page, "entry-3");
  const late = rowFor(page, "entry-55");
  await expect(late).toHaveAttribute("data-lf-place", "rail");
  const inLog = (id: string) => rowInScroller(page, id, "#log");
  expect(await inLog("entry-55")).toMatchObject({ inBand: true, hit: true });
  expect(await inLog("entry-3")).toMatchObject({
    above: true,
    hit: false,
    tabIndex: -1,
  });

  await log.evaluate((el) => {
    const entry = document.getElementById("entry-55")!;
    el.scrollTop +=
      entry.getBoundingClientRect().top - (el.getBoundingClientRect().bottom - 12);
  });
  await scrollSettled(page, "#log");
  await marginsLaidOut(page);
  await expect(late).not.toHaveClass(/\blf-withheld\b/);
  expect(
    await page.evaluate(() => {
      const row = document.querySelector('[data-lf-margin-for="entry-55"]')!;
      const at = row.getBoundingClientRect();
      const foot = document.getElementById("log")!.getBoundingClientRect().bottom;
      const hit = document.elementFromPoint(
        (at.left + at.right) / 2,
        Math.min(at.bottom, foot + 12) - 2,
      );
      return { reaches: at.bottom > foot + 4, hit: row.contains(hit) };
    }),
  ).toEqual({ reaches: true, hit: false });

  await log.evaluate((el) => (el.scrollTop = 0));
  await scrollSettled(page, "#log");
  await rendered(page);
  await expect(early).toHaveAttribute("data-lf-place", "rail");
  expect(await inLog("entry-3")).toMatchObject({ inBand: true, hit: true });
  expect(await inLog("entry-55")).toMatchObject({
    below: true,
    hit: false,
    tabIndex: -1,
  });
});

test("a row behind an inactive tab stays withheld and closed-tab writes lay out no pass", async ({
  page,
  serve,
}) => {
  const served = await serve(TAB_PIN_PAGE, {
    events: [commentOn("shown-para"), commentOn("behind")],
  });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await marginsLaidOut(page);
  const row = rowFor(page, "behind");
  await expect(row).toHaveClass(/\blf-withheld\b/);
  await expect(row).toBeHidden();
  expect(await marginScrollers.call("passesThroughClosedTabWrites", page)).toBe(1);

  await page.getByRole("tab", { name: "Second" }).click();
  await expect(row).not.toHaveClass(/\blf-withheld\b/);
  await expect(row).toBeVisible();
  await page.waitForFunction(() => {
    const r = document.querySelector(
      '.lf-margin-cluster[data-lf-margin-for="behind"]',
    )!;
    return (
      Math.abs(
        r.getBoundingClientRect().top -
          document.querySelector("#behind")!.getBoundingClientRect().top,
      ) <= 2
    );
  });
});

test("rows follow slides a transition shows and hides", async ({ page, serve }) => {
  const served = await serve(DECK_PAGE, {
    events: (["slide-one", "slide-two", "slide-three", "note"] as const).map((id) =>
      commentOn(id),
    ),
  });
  await openPage(page, served.url);
  await resized(page, 1280, 800);
  await marginsLaidOut(page);
  await expect(rowFor(page, "slide-one")).toBeVisible();
  for (const hidden of ["slide-two", "slide-three", "note"] as const) {
    await expect(rowFor(page, hidden)).toHaveClass(/\blf-withheld\b/);
    await expect(rowFor(page, hidden)).toBeHidden();
  }

  // Read two frames after the transitions end, not polled.
  const swapped = await page.evaluate(async () => {
    const one = document.getElementById("slide-one")!;
    const two = document.getElementById("slide-two")!;
    const ended = (slide: HTMLElement, prop: string) =>
      new Promise<void>((res) =>
        slide.addEventListener("transitionend", (e) => {
          if (e.target === slide && e.propertyName === prop) res();
        }),
      );
    const both = Promise.all([ended(one, "transform"), ended(two, "visibility")]);
    one.className = "past";
    two.className = "present";
    await both;
    for (const _ of [1, 2]) await new Promise(requestAnimationFrame);
    const held = (id: string) =>
      document
        .querySelector(`[data-lf-margin-for="${id}"]`)!
        .classList.contains("lf-withheld");
    return { one: held("slide-one"), two: held("slide-two") };
  });
  expect(swapped).toEqual({ one: true, two: false });
  await expect(rowFor(page, "slide-two")).toBeVisible();

  await page.getByText("Notes", { exact: true }).click();
  await expect(rowFor(page, "note")).not.toHaveClass(/\blf-withheld\b/);
  await expect(rowFor(page, "note")).toBeVisible();
});

test("rows stand by words a transition moved once it ends", async ({ page, serve }) => {
  const pad = filler(8);
  const served = await serve(
    leafPage(
      "Moved words",
      `<h1>Moved words</h1>${pad}<div id="mover"><p id="moving">Moving words to quote, which a transition carries down.</p></div>${pad}${pad}`,
      {
        head: "<style>#mover { transition: transform 0.2s; } #mover.moved { transform: translateY(160px); }</style>",
      },
    ),
    {
      events: [
        commentOn("moving", "A comment on this.", "Moving words"),
        commentOn("mover"),
      ],
    },
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await marginsLaidOut(page);

  const before = await page.evaluate(() => {
    const words = document.getElementById("moving")!.getBoundingClientRect().top;
    const marker = (row: string) =>
      document.querySelector(`${row} .lf-margin-marker`)!.getBoundingClientRect().top -
      words;
    return {
      quoted: marker('[data-lf-margin-for="moving"]'),
      box: marker('[data-lf-margin-for="mover"]'),
    };
  });
  // Read right after the two frames following transitionend in the same evaluate so an
  // extra round-trip cannot mask a late layout pass.
  const after = await page.evaluate(async () => {
    const mover = document.getElementById("mover")!;
    const ended = new Promise<void>((res) =>
      mover.addEventListener("transitionend", (e) => {
        if (e.target === mover) res();
      }),
    );
    mover.classList.add("moved");
    await ended;
    for (const _ of [1, 2]) await new Promise(requestAnimationFrame);
    const words = document.getElementById("moving")!.getBoundingClientRect().top;
    const marker = (row: string) =>
      document.querySelector(`${row} .lf-margin-marker`)!.getBoundingClientRect().top -
      words;
    return {
      quoted: marker('[data-lf-margin-for="moving"]'),
      box: marker('[data-lf-margin-for="mover"]'),
    };
  });
  expectNear(after.quoted, before.quoted, 1, { before, after });
  expectNear(after.box, before.box, 1, { before, after });
});

test("a pin and Copy pass under a stuck tab strip", async ({ page, serve }) => {
  const served = await serve(STRIP_PIN_PAGE, { events: [commentOn("under-strip")] });
  await openPage(page, served.url);
  await resized(page, 1280, 800);
  await marginsLaidOut(page);
  await expect(rowFor(page, "under-strip")).toHaveAttribute("data-lf-place", "pin");

  const readUnder = (selector: string) =>
    page.evaluate((sel) => {
      const strip = document.querySelector("#views .lf-tabstrip")!;
      const box = document.querySelector(sel)!;
      const t = box.getBoundingClientRect();
      const s = strip.getBoundingClientRect();
      const cx = (t.left + t.right) / 2;
      return {
        insideStrip: s.top < t.top && t.top < s.bottom,
        hitStrip: strip.contains(document.elementFromPoint(cx, s.bottom - 4)),
        below: box.contains(
          document.elementFromPoint(cx, Math.min(t.bottom, s.bottom + 4) - 1),
        ),
      };
    }, selector);

  await page.evaluate(() => {
    const strip = document
      .querySelector("#views .lf-tabstrip")!
      .getBoundingClientRect();
    const t = document
      .querySelector('[data-lf-margin-for="under-strip"]')!
      .getBoundingClientRect();
    window.scrollBy(0, t.top - strip.height + 10);
  });
  await rendered(page);
  expect(await readUnder('[data-lf-margin-for="under-strip"]')).toEqual({
    insideStrip: true,
    hitStrip: true,
    below: true,
  });

  await page.evaluate(() => {
    const strip = document
      .querySelector("#views .lf-tabstrip")!
      .getBoundingClientRect();
    window.scrollBy(
      0,
      document.getElementById("under-code")!.getBoundingClientRect().top -
        strip.top -
        20,
    );
  });
  await rendered(page);
  const code = await readEdges(page.locator("#under-code"));
  await page.mouse.move(code.left + 30, code.bottom - 4);
  await expect(page.locator(".lf-code-copy")).toBeVisible();
  expect(await readUnder(".lf-code-copy")).toMatchObject({
    insideStrip: true,
    hitStrip: true,
  });
});

test("a row in content skipped until near stands once the page scrolls to it", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "a far section",
      '<h1 id="t">Far</h1><div style="height: 3000px"></div>' +
        '<section id="far-section" style="content-visibility: auto; height: 400px; contain-intrinsic-size: auto 400px">' +
        '<p id="far">Words far down the page, which the browser skips drawing until they near the window.</p>' +
        '</section><div style="height: 1200px"></div>',
    ),
    { events: [commentOn("far")] },
  );
  await openPage(page, served.url);
  await resized(page, 1280, 720);
  await marginsLaidOut(page);
  const row = rowFor(page, "far");
  await expect(row).toHaveClass(/\blf-withheld\b/);

  await page.mouse.move(640, 360);
  for (let i = 0; i < 12; i += 1) {
    await wheelStep(page, 250);
    await rendered(page);
  }
  await expect(page.locator("#far")).toBeInViewport();
  await expect(row).not.toHaveClass(/\blf-withheld\b/);

  const farVisible = (want: boolean) =>
    page.waitForFunction(
      (expected) =>
        document
          .getElementById("far")!
          .checkVisibility({ contentVisibilityAuto: true }) === expected,
      want,
    );
  await scrollInstant(page, 0);
  await farVisible(false);
  await marginsLaidOut(page);
  await expect(row).toHaveClass(/\blf-withheld\b/);

  await page.evaluate(() =>
    scrollTo(0, document.getElementById("far-section")!.offsetTop - 200),
  );
  await farVisible(true);
  await rendered(page);
  // Read once: a later pass would stand the row whether or not drawing brought one.
  expect((await row.getAttribute("class")) ?? "").not.toMatch(/\blf-withheld\b/);
});

test("an authored anchor scope leaves margin controls reachable", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "a scoped note",
      '<h1 id="t">Scoped</h1><p id="flow">In the flow.</p>' +
        '<div id="scope" style="anchor-scope: all"><p id="fixed-note">Behind a scope.</p>' +
        '<p id="sticky-note" style="position: sticky; top: 0">Sticky behind it.</p></div>',
    ),
    {
      events: [commentOn("fixed-note"), commentOn("flow"), commentOn("sticky-note")],
    },
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await marginsLaidOut(page);
  for (const id of ["flow", "fixed-note", "sticky-note"]) {
    await expect(rowFor(page, id)).toBeVisible();
  }
  const [stickyRow, stickyTarget] = await Promise.all([
    readEdges(rowFor(page, "sticky-note")),
    readEdges(page.locator("#sticky-note")),
  ]);
  expectNear(stickyRow.top, stickyTarget.top, 12);
  await page.locator("#scope").evaluate((el) => {
    (el as HTMLElement).style.setProperty("anchor-scope", "none");
  });
  await marginsLaidOut(page);
  await expect(rowFor(page, "fixed-note")).toBeVisible();
});

test(
  "a constrained target carries its row through scroll",
  { tag: ["@firefox", "@webkit"] },
  async ({ browserName, page, serve }) => {
    const served = await serve(PANEL_PAGE);
    await openPage(page, served.url);
    await resized(page, 1280, 900);

    for (const position of [
      "sticky",
      "sticky-ancestor",
      "fixed",
      "fixed-scroller",
    ] as const) {
      await test.step(position, async () => {
        await page.mouse.move(0, 0);
        await marginScrollers.call("offerConstrained", page, position);
        await rendered(page);
        await page.evaluate(() => window.scrollTo(0, 0));
        await rendered(page);
        const before = await marginScrollers.call("constrainedPlace", page);
        expect(before).toMatchObject({ hit: true, withheld: false });

        for (const scroll of [30, 80, 100, 150]) {
          await page.evaluate((y) => {
            const { host, position: pos } = (window as unknown as NonlinearWin)
              .__nonlinear;
            if (pos.startsWith("fixed")) window.scrollTo(0, y);
            if (pos !== "fixed") host.scrollTop = pos === "fixed-scroller" ? y / 3 : y;
          }, scroll);
          await rendered(page);
          const after = await marginScrollers.call("constrainedPlace", page);
          expectNear(after.offset, before.offset, 1, after);
          expect(after).toMatchObject({ hit: true, withheld: false });
        }

        if (position === "fixed" || browserName !== "chromium") return;
        await marginScrollers.call(
          "markConstrained",
          page,
          SUBJECT_MARK,
          FOLLOWER_MARK,
        );
        await rendered(page);
        const box = (await page.locator("#nonlinear-target").boundingBox())!;
        await page.mouse.move(box.x + 20, box.y + 40);
        await assertFollowsInEveryFrame(page, "#constrained-host");
      });
    }
  },
);

test("a stylesheet in head moves a row and tab-count title writes lay out none", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("a moved paragraph", '<p id="t">A paragraph with a comment.</p>'),
    { events: [commentOn("t")] },
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await marginsLaidOut(page);
  expect(
    await marginScrollers.call("passesThroughTitleWrites", page, "a moved paragraph"),
  ).toBe(0);

  const row = rowFor(page, "t");
  const stood = (await readEdges(row)).top;
  await page.evaluate(() => {
    const style = document.createElement("style");
    style.textContent = "#t { position: relative; top: 60px; }";
    document.head.append(style);
  });
  await expect.poll(async () => (await readEdges(row)).top).not.toBe(stood);
  expectNear((await readEdges(row)).top, stood + 60, 1);
});

test("a drawing redrawn each frame lays out no margin pass", async ({
  browser,
  serve,
}) => {
  for (const commented of [[], ["drawing"], ["figure"]] as const) {
    await test.step(commented[0] ?? "none", async () => {
      const served = await serve(DRAWN_PAGE, {
        events: ["above", ...commented, "below"].map((at) => commentOn(at)),
      });
      const page = await openNewPage(browser, served.url, {
        viewport: { width: 1440, height: 900 },
      });
      for (const width of [1440, 390] as const) {
        await resized(page, width, 900);
        await marginsLaidOut(page);
        expect(await marginScrollers.call("passesThroughDrawnFrames", page)).toBe(0);
      }
    });
  }
});

test("a comment on a mark in a drawing follows the mark", async ({ page, serve }) => {
  const served = await serve(DRAWN_PAGE, { events: [commentOn("mark")] });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await marginsLaidOut(page);
  const readBeside = async () =>
    (await readEdges(rowFor(page, "mark"))).top -
    (await readEdges(page.locator("#mark"))).top;
  const stood = await readBeside();
  await page.evaluate(() => {
    (document.getElementById("mark") as unknown as SVGElement).style.transform =
      "translateY(30px)";
  });
  await rendered(page);
  expectNear(await readBeside(), stood, 1);
});

test("distant margin coordinates follow small moves without restatement", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await openPage(page, served.url);
  await resized(page, 1280, 900);
  await marginScrollers.call("offerDistant", page);
  await page.locator("#distant-margin-target").scrollIntoViewIfNeeded();
  await rendered(page);
  const before = await marginScrollers.call("distantTops", page);
  for (const delta of [1, 2, 4]) {
    await page.locator("#distant-margin-target").evaluate((target, y) => {
      (target as HTMLElement).style.setProperty("--target-y", `${y}px`);
    }, 123456.578125 + delta);
    await marginScrollers.waitFor("distantRowAt", page, [before.row + delta]);
    expect(
      (await marginScrollers.call("distantTops", page)).target - before.target,
    ).toBe(delta);
  }
  await dispatchResizes(page, 3);
});

test("a quoted passage scrolled out of its pane withholds its row", async ({
  browser,
  serve,
}) => {
  const text = Array.from(
    { length: 40 },
    (_, i) => `Sentence number ${i} says something about the release.`,
  ).join(" ");
  for (const [name, paneAttr] of [
    ["box", 'style="height:160px;overflow:auto"'],
    ["reading-region", 'data-scrollable="start" style="height:160px"'],
  ] as const) {
    await test.step(name, async () => {
      const served = await serve(
        leafPage(
          "Pane",
          `<h1>Pane</h1><div id="pane" ${paneAttr}><p id="long">${text} Finally the last words land.</p></div>`,
        ),
        { events: [commentOn("long", "On its end", "the last words land")] },
      );
      const page = await openNewPage(browser, served.url, {
        viewport: { width: 1440, height: 900 },
      });
      await marginsLaidOut(page);
      const inPane = () => rowInScroller(page, "long", "#pane");
      expect(await inPane()).toMatchObject({ below: true, hit: false, tabIndex: -1 });
      expect(
        await marginScrollers.call("scrollPasses", page.locator("#pane"), ["end"]),
      ).toBe(0);
      expect(await inPane()).toMatchObject({ inBand: true, hit: true });
      expect(
        await marginScrollers.call("scrollPasses", page.locator("#pane"), [0]),
      ).toBe(0);
      expect(await inPane()).toMatchObject({ below: true, hit: false });
      // #9925: the tab stop updates once IntersectionObserver reports the clipped row.
      await expect(rowFor(page, "long").locator(".lf-margin-marker")).toHaveAttribute(
        "tabindex",
        "-1",
      );
    });
  }
});
