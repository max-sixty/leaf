/** Which words or element the comment box and its card attach to: the passage's first
 *  words along the line, its whole block for clearance, and one part of a drawing. */
import type { Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  expectNear,
  openNewPage,
  openPage,
  rendered,
  resized,
  select,
  sending,
  waitUntilReady,
  wordBox,
} from "../../harness/waits.ts";
import {
  BOX,
  boxEdges,
  CARD,
  dragWords,
  FIELD,
  firstSlot,
  openSized,
  placement,
  reopenCard,
  sendFromBox,
  shownCard,
  typeInBox,
  widthOf,
} from "./helpers.ts";
import { type Edges, readEdges } from "../../harness/actions.ts";

/** Require `rect` to stand wholly over or wholly under `block`. */
function expectClearOf(rect: Edges, block: Edges): void {
  expect(
    rect.bottom <= block.top || rect.top >= block.bottom,
    JSON.stringify({ rect, block }),
  ).toBe(true);
}

/** Search the page for `words`, which offers the comment box on them. */
async function findWords(page: Page, words: string): Promise<void> {
  await page.keyboard.press("/");
  await page.keyboard.insertText(words);
  await page.keyboard.press("Enter");
}

const sourcePage = (title: string, language: string) =>
  leafPage(
    title,
    `<div><h1>Review the handler</h1><pre id="source"><code${language}>` +
      'const answer = {\n  decision: "Keep",\n  does: "Keep the active card",\n};' +
      "</code></pre><p>The handler records the current decision.</p></div>",
    { layout: null },
  );

for (const [route, width] of [
  ["pointer", 1000],
  ["search", 1650],
] as const) {
  test(`a quoted passage keeps its inline attachment before and after Send (${route})`, async ({
    browser,
    serve,
  }) => {
    const served = await serve(sourcePage("passage attachment", ""));
    const page = await openNewPage(browser, served.url, {
      viewport: { width, height: 900 },
    });
    const source = page.locator("#source");
    const words = "Keep the active card";
    const { x } = await wordBox(source, words);
    if (route === "pointer") await dragWords(source, words);
    else await findWords(page, words);
    await expect(page.locator(BOX)).toHaveAttribute(
      "data-lf-placement",
      /(top|bottom)-start/,
    );
    await rendered(page);
    // The wide block is clearance, not the passage's inline attachment.
    const expectAttached = async (rect: Edges) => {
      expectNear(rect.left, x, 1, { rect, x });
      expectClearOf(rect, await readEdges(source));
    };
    await expectAttached(await boxEdges(page));
    await page.locator(FIELD).click();
    const before = await typeInBox(page, "Keep this meaning explicit.");
    await expectAttached(before);
    const after = await sendFromBox(page);
    await expectAttached(after);
    expectNear(after.left, before.left, 1, { before, after });
  });
}

test("a right-edge passage reopens a usable card without moving typing", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "right edge passage",
      '<div><h1>Review the note</h1><p id="edge">Needle</p><p>Keep its thread usable.</p></div>',
      {
        head: "<style>main > div { max-inline-size: 19rem; } #edge { text-align: right; }</style>",
        layout: null,
      },
    ),
  );
  const page = await openNewPage(browser, served.url, {
    viewport: { width: 1024, height: 900 },
  });
  await findWords(page, "Needle");
  await page.locator(FIELD).click();
  const before = await typeInBox(page, "A note");
  const after = await typeInBox(
    page,
    " with enough words to widen and wrap. ".repeat(5),
  );
  expectNear(after.left, before.left, 1, { before, after });
  await sendFromBox(page);
  await expect(page.locator(`${CARD} .lf-page-thread`)).toBeFocused();
  const card = await reopenCard(page);
  const room = await placement.call("commentRoom", page);
  const minimum = await placement.call("cardMinimum", page);
  expect(widthOf(card)).toBeGreaterThanOrEqual(Math.min(minimum, room.width) - 1);
  expect(card.left).toBeGreaterThanOrEqual(room.left - 1);
  expect(card.right).toBeLessThanOrEqual(room.right + 1);
});

// A chart whose points are compared with one another, and a drawing the page's author
// wrote with named parts, both as wide as the column.
const DRAWINGS = leafPage(
  "Parts of drawings",
  `<h1 id="title">Parts of drawings</h1>
<p>A comment on one part of a drawing is read against the parts round it.</p>
<lf-chart id="weeks"><pre>
{
  ariaLabel: "Gas used by week, falling",
  marks: [
    Plot.dot(
      [604, 588, 561, 512, 470].map((gas, i) =&gt; ({week: i + 1, gas})),
      {x: "week", y: "gas", r: 4},
    ),
  ],
}
</pre></lf-chart>
<svg id="house" viewBox="0 0 700 260" width="700" height="260">
<title>A house with three rooms</title>
<g id="loft"><rect x="20" y="20" width="200" height="90" fill="#ccd"/></g>
<g id="hall"><rect x="250" y="140" width="200" height="90" fill="#ccd"/></g>
<g id="bath"><rect x="480" y="20" width="200" height="90" fill="#ccd"/></g>
</svg>
${"<p>A page long enough to scroll.</p>".repeat(30)}`,
);

for (const margin of [true, false]) {
  test(`a comment on a part of a drawing leaves the other parts in view (${margin ? "room" : "no room"} in the margin)`, async ({
    browser,
    serve,
  }) => {
    const page = await openSized(
      browser,
      await serve(DRAWINGS),
      margin ? 1440 : 1000,
      900,
    );
    await expect(page.locator("#weeks svg[role=img]")).toBeVisible();
    for (const [drawing, part] of [
      ["#weeks", page.locator("#weeks [data-lf-plot=dot] circle").nth(3)],
      ["#house", page.locator("#hall")],
    ] as const) {
      await test.step(drawing, async () => {
        await page
          .locator(drawing)
          .evaluate((node) =>
            node.scrollIntoView({ block: "center", behavior: "instant" }),
          );
        await rendered(page);
        // A dot drawn as an outline leaves its middle to the drawing beneath, so the
        // pointer goes to where the part stands.
        const at = await readEdges(part);
        await page.keyboard.down("Alt");
        await page.mouse.click((at.left + at.right) / 2, (at.top + at.bottom) / 2);
        await page.keyboard.up("Alt");
        await expect(page.locator(BOX)).toHaveAttribute(
          "data-lf-placement",
          margin ? /^right/ : /^(top|bottom)/,
        );
        const box = await typeInBox(page, "Was the boiler off?");
        const detail = { at, box };
        let held: "top" | "bottom" = "top";
        if (margin) {
          const whole = await readEdges(page.locator(drawing));
          expect(box.left).toBeGreaterThanOrEqual(whole.right);
          expectNear(await firstSlot(page), at.top, 16, detail);
        } else {
          expect(box.left).toBeLessThanOrEqual(at.left);
          expect(box.right).toBeGreaterThanOrEqual(at.left);
          const over = at.top - box.bottom;
          if (over >= 0) held = "bottom";
          const gap = Math.max(over, box.top - at.bottom);
          expect(gap, JSON.stringify(detail)).toBeGreaterThanOrEqual(0);
          expect(gap, JSON.stringify(detail)).toBeLessThanOrEqual(48);
        }
        const scrolled = await page.evaluate(() => scrollY);
        await sending(page, "the comment", () => page.keyboard.press("Enter"));
        const stood = await shownCard(page);
        const carried = (await page.evaluate(() => scrollY)) - scrolled;
        expectNear(stood.left, box.left, 1, { box, stood });
        expectNear(stood[held] + carried, box[held], 1, { box, stood, carried });
        await page.keyboard.press("Escape");
        await page.mouse.click(4, 300);
        await expect(page.locator(CARD)).toBeHidden();
      });
    }
  });
}

test("a multiline passage attaches to its first words through focus, reflow and Send", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    sourcePage("Multiline attachment", ' class="language-javascript"'),
  );
  const page = await openNewPage(browser, served.url, {
    viewport: { width: 1440, height: 900 },
  });
  const source = page.locator("#source");
  // The passage runs from the first `Keep` to a later, less indented line, whose start
  // cannot move the attachment. Highlighting splits the code into several text nodes.
  const passage = () =>
    source.locator("code").evaluate((code, words: string) => {
      const start = code.textContent.indexOf(words);
      const end = start + words.length;
      const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      let offset = 0;
      for (let node; (node = walker.nextNode() as Text | null);) {
        const next = offset + node.length;
        if (offset <= start && start < next) range.setStart(node, start - offset);
        if (offset < end && end <= next) range.setEnd(node, end - offset);
        offset = next;
      }
      const drawn = [...range.getClientRects()].filter((r) => r.width && r.height);
      return {
        first: drawn[0]!.toJSON() as DOMRect,
        last: drawn.at(-1)!.toJSON() as DOMRect,
        left: range.getBoundingClientRect().left,
      };
    }, 'Keep",\n  does: "Keep the active card');
  const { first, last } = await passage();
  await select(
    page,
    [first.left + 1, first.top + first.height / 2],
    [last.right - 1, last.top + last.height / 2],
  );
  const field = page.locator(FIELD);
  await expect(field).toBeVisible();

  const expectAttached = async (selector: string) => {
    await rendered(page);
    const words = await passage();
    // The page tells the first words from the whole range's left edge.
    expect(words.first.left - words.left).toBeGreaterThan(50);
    const rect = await readEdges(page.locator(selector));
    expectNear(rect.left, words.first.left, 1, { rect, words });
    expectClearOf(rect, await readEdges(source));
    return rect;
  };
  const note = "Keep this meaning explicit.";
  await expectAttached(BOX);
  await field.click();
  await page.keyboard.insertText(note);
  await expect(field).toBeFocused();
  expect(await page.evaluate(() => getSelection()!.isCollapsed)).toBe(true);
  await expectAttached(BOX);
  await resized(page, 1200, 900);
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty("value", note);
  await expectAttached(BOX);
  await page.reload({ waitUntil: "load" });
  await waitUntilReady(page);
  await expect(field).toHaveJSProperty("value", note);
  const before = await expectAttached(BOX);
  await field.click();
  await sendFromBox(page);
  const after = await expectAttached(CARD);
  expectNear(after.left, before.left, 1, { before, after });
  await expect(page.locator(`${CARD} .lf-page-thread`)).toBeFocused();
  await reopenCard(page);
  await expectAttached(CARD);
});

test("a box under right-to-left words stands at their first word", async ({
  browser,
  serve,
}) => {
  const prose =
    "يبدأ النص من اليمين ويمتد إلى اليسار، وتقرأ الكلمات بهذا الاتجاه في كل سطر من" +
    " أسطر الفقرة الطويلة التي تملأ عرض العمود بأكمله قبل أن تلتف إلى السطر التالي.";
  const served = await serve(
    leafPage("نص", `<p id="prose">${prose}</p><p>فقرة بعد النص.</p>`).replace(
      '<html lang="en">',
      '<html lang="ar" dir="rtl">',
    ),
  );
  const page = await openNewPage(browser, served.url, {
    viewport: { width: 900, height: 600 },
  });
  const lines = await page.locator("#prose").evaluate((el) => {
    const text = el.firstChild as Text;
    const range = document.createRange();
    range.setStart(text, text.data.indexOf("من اليمين"));
    range.setEnd(text, text.data.length - 1);
    return [...range.getClientRects()]
      .filter((r) => r.width && r.height)
      .map((r) => r.toJSON() as DOMRect);
  });
  // The passage wraps, and its first line runs far past the box's width from its first
  // word, so the two ends of that line are told apart.
  const [first, last] = [lines[0]!, lines.at(-1)!];
  expect(lines.length).toBeGreaterThan(1);
  expect(first.width).toBeGreaterThan(400);
  await select(
    page,
    [first.right - 2, first.top + first.height / 2],
    [last.left + 2, last.top + last.height / 2],
  );
  await expect(page.locator(FIELD)).toBeVisible();
  await rendered(page);
  const selected = await page.evaluate(
    () =>
      [...getSelection()!.getRangeAt(0).getClientRects()]
        .find((r) => r.width && r.height)!
        .toJSON() as DOMRect,
  );
  expect(selected.width).toBeGreaterThan(400);
  const box = await boxEdges(page);
  expect(box.top).toBeGreaterThanOrEqual(
    (await readEdges(page.locator("#prose"))).bottom,
  );
  expectNear(box.right, selected.right, 1, { box, selected });
});

test("a box beside words that start in a padded element stands at their line", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Chip",
      '<p id="prose"><span style="display:inline-block;padding:36px 48px">First words</span> ' +
        `${"and the rest of the paragraph runs on past the chip. ".repeat(6)}</p>`,
    ),
  );
  const page = await openNewPage(browser, served.url, {
    viewport: { width: 1700, height: 800 },
  });
  const words = await wordBox(page.locator("#prose"), "First words");
  await page.locator("#prose").evaluate((prose) => {
    const range = document.createRange();
    range.setStart(prose, 0);
    range.setEnd(prose.lastChild!, 30);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
  });
  await page.keyboard.press("c");
  await expect(page.locator(FIELD)).toBeVisible();
  await rendered(page);
  await expect(page.locator(BOX)).toHaveAttribute("data-lf-placement", "right-start");
  expectNear(await firstSlot(page), words.y, 8);
});

test(
  "a floating box follows words alone in a shadow scroller",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Words in a shadow scroller",
        '<h1 id="t">Words</h1><div id="host"></div><div style="height:2000px"></div>',
      ),
    );
    await openPage(page, served.url);
    await placement.call("standBesideShadowWords", page.locator("#host"));
    await rendered(page);
    const before = await placement.call("shadowWordsOffset", page);
    await page.locator("#host pre").evaluate((scroller) => {
      scroller.scrollTop = 20;
    });
    await rendered(page);
    const after = await placement.call("shadowWordsOffset", page);
    expect(after.plane).toBe("page");
    expectNear(after.offset, before.offset, 1, { before, after });
  },
);

for (const scale of [0.5, 2]) {
  test(`room for a surface uses the scrollport's visible scale (${scale})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Room beside scaled words",
        `<h1>Room beside scaled words</h1>
<div style="transform:scale(${scale});transform-origin:left top">
<div id="scroller" style="height:300px;overflow:auto;width:300px">
<div style="height:180px"></div><p id="target">Words to discuss.</p>
<div style="height:1200px"></div></div></div>`,
      ),
    );
    await openPage(page, served.url);
    // One request exposes the surface without scrolling its passage away.
    const reading = await placement.call(
      "roomUnder",
      page.locator("#target"),
      "scroller",
    );
    expect(reading).toMatchObject({ moved: true, visible: true });
    expect(reading.overflow).toBeGreaterThan(5);
    expectNear(reading.remaining, 0, 0.5, reading);
  });
}
