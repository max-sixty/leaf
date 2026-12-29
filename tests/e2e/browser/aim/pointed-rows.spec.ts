/** A comment on a whole target stands by the row the user pointed at: its box, its margin
 *  row and its card, through sending, travel, revisions, reflow and undo. Where it stands
 *  is presentation, so its event still names the whole target. */
import type { Locator, Page } from "playwright/test";
import { boxOf, commentOn, saveSource, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, type ServedPage, type ServeFixture } from "../../harness/serve.ts";
import {
  expectNear,
  openPage,
  rendered,
  resized,
  scrollSettled,
  sending,
  told,
} from "../../harness/waits.ts";
import { scrollInstant } from "../margin/helpers.ts";
import { rep } from "../widgets/helpers.ts";
import { altClick, openCompactComment, openSource, scrollIntoView } from "./helpers.ts";

test.use({ watchShifts: false });

const CARD = ".lf-margin-preview";

const TALL_ROWS_PAGE = leafPage(
  "A tall section",
  "<h1>Review</h1><p>These rows are commented on as one section.</p>" +
    '<section id="whole"><h2>Rows</h2>' +
    rep(80, (n) => `<p>Row ${n}: compute(${n});</p>`) +
    "</section><p>After the rows.</p>",
);

// The group opens with words rather than a heading, so it draws no Comment mark of its
// own (`<ThreadMark />`), which would carry the comments on it in place of margin rows.
const TALL_QUESTION_PAGE = leafPage(
  "A tall Ask",
  '<h1>Route</h1><lf-group id="way" label="Which way?"><p>Which way?</p>' +
    rep(30, (n) => `<p>Consideration ${n} about the route, at length.</p>`) +
    '<lf-options id="route"><lf-option id="north">North</lf-option>' +
    '<lf-option id="south">South</lf-option></lf-options></lf-group><p>After.</p>',
);

/** Where the pointed row, the comment box, the margin cluster and the card stand. */
const readPointed = (page: Page) =>
  page.evaluate(() => {
    const row = document.querySelectorAll("#whole p").item(50).getBoundingClientRect();
    const top = (selector: string) =>
      document.querySelector(selector)?.getBoundingClientRect().top ?? NaN;
    return {
      row: row.top,
      height: row.height,
      bar: top(".lf-anchored-comment-box"),
      cluster: top(".lf-margin-cluster"),
      card: top(".lf-margin-preview"),
      section: top("#whole"),
    };
  });

/** Every margin row about `target`: a number it keeps for as long as its host does, and
 *  its top measured from the target's. */
const rowsOn = (page: Page, target: string) =>
  page.evaluate((id) => {
    const at = document.getElementById(id)!.getBoundingClientRect().top;
    const known = (Reflect.get(window, "__rows") as Map<Element, number>) ?? new Map();
    Reflect.set(window, "__rows", known);
    return [...document.querySelectorAll<HTMLElement>("[data-lf-margin-for]")]
      .filter((row) => row.dataset["lfMarginFor"] === id)
      .map((row): [number, number] => {
        if (!known.has(row)) known.set(row, known.size);
        return [known.get(row)!, Math.round(row.getBoundingClientRect().top - at)];
      })
      .sort((a, b) => a[0] - b[0]);
  }, target);

const depthIn = (row: Locator, target: string) =>
  row.evaluate(
    (node, id) =>
      Math.round(
        node.getBoundingClientRect().top -
          document.getElementById(id)!.getBoundingClientRect().top,
      ),
    target,
  );

const pointedRow = (page: Page) => page.locator("#whole p").nth(50);

/** ⌥-click `row` at `position` and send `text`, leaving its card open. */
async function pointAt(
  page: Page,
  row: Locator,
  text: string,
  position: { x: number; y: number },
): Promise<void> {
  await scrollIntoView(page, row);
  await altClick(row, position);
  await writeField(await openCompactComment(page), text);
  await sending(page, text, () => page.keyboard.press("Enter"));
}

async function pointAComment(page: Page, text: string, x = 60): Promise<void> {
  await pointAt(page, pointedRow(page), text, { x, y: 5 });
  await page.keyboard.press("Escape");
  await rendered(page);
}

async function openRows(page: Page, serve: ServeFixture): Promise<ServedPage> {
  const served = await openSource(page, serve, TALL_ROWS_PAGE, 1440, 900);
  await expect(page.locator("#whole p")).toHaveCount(80);
  return served;
}

const lastEvent = async (served: ServedPage) => (await served.readEvents()).at(-1)!;

test("a comment on a whole target stands by the row it was pointed at", async ({
  page,
  serve,
}) => {
  const served = await openRows(page, serve);
  const row = pointedRow(page);
  await scrollIntoView(page, row);
  await altClick(row, { x: 60, y: 5 });
  const field = await openCompactComment(page);
  await rendered(page);
  let at = await readPointed(page);
  expect(at.section).toBeLessThan(-at.height * 20);
  expectNear(at.bar, at.row, 2 * at.height, at);

  await writeField(field, "Why this line?");
  await sending(page, "the comment on the whole section", () =>
    page.keyboard.press("Enter"),
  );
  expect(await lastEvent(served)).toMatchObject({ kind: "comment" });
  expect((await lastEvent(served))["anchor"]).toEqual({ element: "whole" });
  await rendered(page);
  at = await readPointed(page);
  expectNear(at.cluster, at.row, at.height, at);
  expectNear(at.card, at.row, 2 * at.height, at);

  await page.keyboard.press("Escape");
  await scrollInstant(page, 0);
  await rendered(page);
  await page.keyboard.press("t");
  await expect(page.locator(CARD)).toBeVisible();
  await scrollSettled(page);
  await rendered(page);
  at = await readPointed(page);
  expect(at.row).toBeGreaterThan(0);
  expect(at.row).toBeLessThan(900);
  expectNear(at.card, at.row, 2 * at.height, at);
});

test("a comment pointed deep in a question takes the question's marker", async ({
  page,
  serve,
}) => {
  // Commenting on a question hands it to the agent, so its question marker leaves.
  const served = await openSource(page, serve, TALL_QUESTION_PAGE, 1440, 900);
  await rendered(page);
  const before = await rowsOn(page, "way");
  expect(before.length).toBeGreaterThan(0);
  for (const [, top] of before) expect(Math.abs(top)).toBeLessThanOrEqual(8);
  const pointed = page.locator("#way p").nth(25);
  await pointAt(page, pointed, "About this row.", { x: 20, y: 5 });
  expect((await lastEvent(served))["anchor"]).toEqual({ element: "way" });
  await page.keyboard.press("Escape");
  await rendered(page);
  const depth = await depthIn(pointed, "way");
  expect(depth).toBeGreaterThan(400);
  await expect(
    page.locator('[data-lf-margin-for="way"] > .lf-margin-marker'),
  ).toHaveAttribute("data-lf-kinds", "comment");
  const after = await rowsOn(page, "way");
  expect(after).toHaveLength(1);
  expectNear(after[0]![1], depth, 30);
});

test("a pointed comment leaves an earlier thread's row at the target's top", async ({
  page,
  serve,
}) => {
  const served = await serve(TALL_ROWS_PAGE);
  const { id: first } = await served.appendEvent(
    commentOn("whole", "The whole section first."),
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await rendered(page);
  const before = await rowsOn(page, "whole");
  expect(before.length).toBeGreaterThan(0);
  for (const [, top] of before) expect(Math.abs(top)).toBeLessThanOrEqual(8);
  await pointAComment(page, "About this row.", 20);
  expect((await lastEvent(served))["anchor"]).toEqual({ element: "whole" });
  const depth = await depthIn(pointedRow(page), "whole");
  expect(depth).toBeGreaterThan(400);
  const after = new Map(await rowsOn(page, "whole"));
  for (const [index, top] of before) {
    expect(after.has(index)).toBe(true);
    expectNear(after.get(index)!, top, 8);
    after.delete(index);
  }
  expect(after.size, "the pointed comment has no row of its own").toBe(1);
  expectNear([...after.values()][0]!, depth, 30);

  // The walk reaches the first thread at the target's top, before the pointed one.
  await page.keyboard.press("t");
  const shown = page.locator(`${CARD} .lf-page-thread`);
  await expect(shown).toHaveCount(1);
  if ((await shown.getAttribute("data-lf-thread")) !== first) {
    await page.keyboard.press("Shift+t");
  }
  await expect(shown).toHaveAttribute("data-lf-thread", first);
  await scrollSettled(page);
  await rendered(page);
  expectNear(
    (await boxOf(page.locator(CARD))).y,
    (await boxOf(page.locator("#whole"))).y,
    60,
  );
});

test("a pointed comment finds its row again after a revision replaces it", async ({
  page,
  serve,
}) => {
  const served = await serve(TALL_ROWS_PAGE);
  await openPage(page, served.baseUrl);
  await resized(page, 1440, 900);
  await pointAComment(page, "Why this line?");
  const replaced = await pointedRow(page).elementHandle();
  await saveSource(
    served,
    page,
    TALL_ROWS_PAGE.replace("A tall section", "A tall section, revised")
      .replace('<section id="whole">', '<article id="whole">')
      .replace("</section>", "</article>"),
  );
  await expect(page).toHaveTitle("A tall section, revised");
  await page.waitForFunction(
    (row) => document.querySelectorAll("#whole p").item(50) !== row,
    replaced,
  );
  await rendered(page);
  const at = await readPointed(page);
  expectNear(at.cluster, at.row, at.height, at);
});

test("typing in a pointed comment's card brings its row back", async ({
  page,
  serve,
}) => {
  await openRows(page, serve);
  await pointAComment(page, "Why this line?");
  await scrollInstant(page, 0);
  await rendered(page);
  await page.keyboard.press("t");
  const reply = page.locator(`${CARD} leaf-text`);
  await expect(reply).toBeVisible();
  await scrollSettled(page);
  await page.keyboard.press("c");
  await expect(reply).toBeFocused();
  await page.keyboard.type("Still");
  await page.evaluate(() => scrollBy({ top: -700, behavior: "instant" }));
  await rendered(page);
  // The section around the row still overlaps the window, so bringing the section into
  // view would move nothing.
  expect((await boxOf(reply)).y).toBeGreaterThan(900);
  await page.keyboard.type(" here");
  await scrollSettled(page);
  await rendered(page);
  const box = await boxOf(reply);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(900);
});

test("comments pointed at one row stand as one margin row", async ({ page, serve }) => {
  await openRows(page, serve);
  await pointAComment(page, "First about this line.", 60);
  const first = await rowsOn(page, "whole");
  expect(first).toHaveLength(1);
  await pointAComment(page, "Second about this line.", 200);
  expect(await rowsOn(page, "whole")).toEqual(first);
});

test("a pointed row is announced where it stands and by its words", async ({
  page,
  serve,
}) => {
  await openRows(page, serve);
  await pointAComment(page, "Why this line?");
  const marker = page.locator('[data-lf-margin-for="whole"] > .lf-margin-marker');
  await marker.focus();
  const percent = async () => {
    await expect(marker).toHaveAttribute("aria-label", /\d+ percent down/);
    const name = (await marker.getAttribute("aria-label"))!;
    return { name, down: Number(/(\d+) percent down/.exec(name)![1]) };
  };
  const said = await percent();
  const stands = await pointedRow(page).evaluate((row) => {
    const main = document.querySelector("main")!;
    const from = row.getBoundingClientRect().top - main.getBoundingClientRect().top;
    return Math.round((from / main.scrollHeight) * 100);
  });
  expectNear(said.down, stands, 3, said);
  expect(said.name).toContain("Row 50: compute(50);");
  // The page growing below the row leaves it less far down, as its name says while focus
  // stays on it.
  await page.evaluate(() => {
    const more = document.createElement("div");
    more.style.height = "4000px";
    document.querySelector("main")!.append(more);
  });
  await rendered(page);
  await expect(marker).toBeFocused();
  expect((await percent()).down).toBeLessThan(said.down);
});

const cells = (cell: (words: string) => string) =>
  `<table id="within">${rep(
    40,
    (n) =>
      `<tr><td>${cell(`Row ${n} first cell`)}</td><td>${cell(`Row ${n} second cell`)}</td></tr>`,
  )}</table>`;
const TABLE_ROW = "#within tr >> nth=30";

/** What two comments pointed within one line of a target press, and the row where that
 *  line stands (the target's top where none is named). */
const POINTED_WITHIN: readonly {
  readonly name: string;
  readonly body: string;
  readonly presses: readonly string[];
  readonly line?: string;
}[] = [
  {
    // A paragraph's words and code inline in its third line both stand at the paragraph.
    name: "code",
    body:
      '<p id="within" style="width: 260px">' +
      "Words the paragraph runs through at length. ".repeat(3) +
      "<code>inline_code()</code> " +
      "and more words after it, to a fourth line. ".repeat(2) +
      "</p>",
    presses: ["#within", "#within code"],
  },
  {
    // A drawing's shapes have no lines, however far down the figure its picture stands.
    name: "drawing",
    body:
      '<figure id="within"><figcaption>A caption above the picture, which stands ' +
      "below it.</figcaption><svg viewBox='0 0 240 200' width='240' height='200'>" +
      "<rect x='2' y='2' width='100' height='190' fill='#ddd'></rect></svg></figure>",
    presses: ["#within svg rect", "#within svg"],
  },
  {
    // Two cells of one row are the one line the user pointed at.
    name: "table",
    body: cells((words) => words),
    presses: [`${TABLE_ROW} >> td >> nth=0`, `${TABLE_ROW} >> td >> nth=1`],
    line: TABLE_ROW,
  },
  {
    name: "cell blocks",
    body: cells((words) => `<p>${words}</p>`),
    presses: [`${TABLE_ROW} >> td >> nth=0 >> p`, `${TABLE_ROW} >> td >> nth=1 >> p`],
    line: TABLE_ROW,
  },
  {
    // A target's own row stands at its first line already, so a comment pointed there
    // joins it. The group opens with words, so it draws no Comment mark of its own, and
    // those words carry no id, so they point at the group.
    name: "first line",
    body:
      '<lf-group id="within" label="Which way?"><p>Which way?</p><lf-options id="route">' +
      '<lf-option id="north">North</lf-option><lf-option id="south">South' +
      "</lf-option></lf-options></lf-group>",
    presses: ["#within > p"],
  },
];

for (const { name, body, presses, line } of POINTED_WITHIN) {
  test(`comments pointed within one line share its row (${name})`, async ({
    page,
    serve,
  }) => {
    const source = leafPage("Within", `<h1>Within</h1>${body}`);
    await openSource(page, serve, source, 1440, 900);
    for (const [n, press] of presses.entries()) {
      await pointAt(page, page.locator(press), `Comment ${n}.`, { x: 4, y: 4 });
      await page.keyboard.press("Escape");
      await rendered(page);
    }
    const depth = line ? await depthIn(page.locator(line), "within") : 0;
    const rows = await rowsOn(page, "within");
    expect(rows).toHaveLength(1);
    expectNear(rows[0]![1], depth, 8);
    if (name === "table") {
      // Named by the row's words as the page reads them, one cell apart from the next.
      await expect(
        page.locator('[data-lf-margin-for="within"] .lf-margin-marker'),
      ).toHaveAttribute("aria-label", /“Row 30 first cell Row 30/);
    }
  });
}

test("a reflow keeps a pointed comment in its row and its reply going", async ({
  page,
  serve,
}) => {
  // Set close, so the pointed line starts within a margin row of the section's top at
  // full width and further than that once narrow.
  await openSource(
    page,
    serve,
    leafPage(
      "Reflow",
      '<h1>Reflow</h1><section id="s"><p style="margin: 0">' +
        "An opening line that fits the column at full width and wraps when" +
        ' narrow.</p><p style="margin: 0">The second paragraph,' +
        " which the comment points at.</p></section>",
    ),
    1440,
    900,
  );
  const first = page.locator("#s p").first();
  const oneLine = (await boxOf(first)).height;
  await pointAt(page, page.locator("#s p").nth(1), "About the second paragraph.", {
    x: 20,
    y: 5,
  });
  await page.keyboard.press("Escape");
  await rendered(page);
  const rows = await rowsOn(page, "s");
  expect(rows).toHaveLength(1);
  await page.keyboard.press("t");
  const reply = page.locator(`${CARD} leaf-text`);
  await expect(reply).toBeVisible();
  await page.keyboard.press("c");
  await expect(reply).toBeFocused();
  await page.keyboard.type("Still writing");
  await page.keyboard.press("ArrowLeft");

  // A phone's column is narrower than the opening line in any font.
  await resized(page, 390, 900);
  await rendered(page);
  expect((await boxOf(first)).height).toBeGreaterThan(oneLine * 1.5);
  expect((await rowsOn(page, "s")).map(([index]) => index)).toEqual(
    rows.map(([index]) => index),
  );
  // A phone's window leaves no room for the card, so its reply goes on in the panel.
  const typed = page.locator(".lf-fp-field leaf-text");
  await expect(typed).toBeFocused();
  await expect(typed).toHaveJSProperty("value", "Still writing");
  await expect(typed).toHaveJSProperty("selectionStart", "Still writin".length);
});

test("undoing a settle brings a pointed comment back to its row", async ({
  page,
  serve,
}) => {
  const served = await serve(TALL_ROWS_PAGE);
  await served.appendEvent(
    commentOn("whole", "Another thread, still open on the section."),
  );
  await openPage(page, served.baseUrl);
  await resized(page, 1440, 900);
  await expect(page.locator("#whole p")).toHaveCount(80);
  await pointAComment(page, "Why this line?");
  const tops = async () =>
    (await rowsOn(page, "whole")).map(([, top]) => top).sort((a, b) => a - b);
  const pointed = await tops();
  expect(pointed).toHaveLength(2);
  const root = await lastEvent(served);
  expect(root["kind"]).toBe("comment");
  const settle = await served.appendEvent({
    kind: "resolve",
    author: "user",
    thread: root["id"],
  });
  await told(page);
  await rendered(page);
  expect(await tops()).toHaveLength(1);
  await served.appendEvent({ kind: "undo", author: "user", undoes: settle.id });
  await told(page);
  await rendered(page);
  const back = await tops();
  expect(back).toHaveLength(2);
  for (const [at, top] of back.entries()) expectNear(top, pointed[at]!, 8);
});
